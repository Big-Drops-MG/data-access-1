import { randomUUID } from "node:crypto"

import { and, eq, gte, lt, sql } from "drizzle-orm"
import { UnrecoverableError } from "bullmq"

import { domain, feedbackItem, providerReport } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import {
  PROVIDER_METRICS_TABLE,
  clickhouseInsert,
} from "@workspace/db/clickhouse"
import { getContextLogger } from "@workspace/logger"
import {
  closeAlert,
  getEtDayRange,
  openAlert,
  recordIntegrationResult,
} from "@workspace/shared"

import { PostmasterHttpError, queryPostmaster } from "./postmaster.js"

const POSTMASTER_TOKEN_URL = "https://oauth2.googleapis.com/token"
const SNDS_DATA_URL_DEFAULT =
  "https://sendersupport.olc.protection.outlook.com/snds/data.aspx"
const SNDS_IP_STATUS_URL_DEFAULT =
  "https://sendersupport.olc.protection.outlook.com/snds/ipStatus.aspx"
const HTTP_TIMEOUT_MS = 10_000

export const PROVIDER_CREDENTIALS_INVALID_ALERT_TYPE =
  "provider_credentials_invalid" as const
export const GOOGLE_POSTMASTER_INTEGRATION = "google_postmaster" as const
export const SNDS_INTEGRATION = "snds" as const

export type ProviderMetricsProviderKey =
  typeof GOOGLE_POSTMASTER_INTEGRATION | typeof SNDS_INTEGRATION

export function providerCredsAlertDedupeKey(
  provider: ProviderMetricsProviderKey
): string {
  return `provider_creds:${provider}`
}

export type PostmasterCredentials = {
  clientId: string
  clientSecret: string
  refreshToken: string
}

export type ProviderMetricsPullEnv = {
  GOOGLE_POSTMASTER_CLIENT_ID?: string
  GOOGLE_POSTMASTER_CLIENT_SECRET?: string
  GOOGLE_POSTMASTER_REFRESH_TOKEN?: string
  SNDS_KEY?: string
  SNDS_DATA_URL?: string
  SNDS_IP_STATUS_URL?: string
}

export type ProviderMetricInsertRow = {
  day: string
  provider: string
  target: string
  metric: string
  value: number
  source_report_id: string
  version: number
}

export type ProviderMetricsPullResult = {
  google: { domains: number; rows: number; skipped: boolean }
  snds: { ips: number; rows: number; skipped: boolean }
  yahoo: { rows: number; skipped: boolean }
  jmrp: { rows: number; skipped: boolean }
  rows: number
}

export type MetricsFetch = (
  url: string,
  init?: RequestInit
) => Promise<Response>

export function sndsFilterResultToValue(
  raw: string | undefined | null
): number | null {
  if (!raw) {
    return null
  }
  const normalized = raw.trim().toUpperCase()
  if (
    normalized === "GREEN" ||
    normalized.includes("GREEN") ||
    normalized === "0"
  ) {
    return 1
  }
  if (normalized === "YELLOW" || normalized.includes("YELLOW")) {
    return 2
  }
  if (normalized === "RED" || normalized.includes("RED")) {
    return 3
  }
  const asNumber = Number(normalized)
  if (Number.isFinite(asNumber)) {
    return asNumber
  }
  return null
}

export function parseComplaintRate(
  raw: string | undefined | null
): number | null {
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  if (trimmed === "" || trimmed === "-" || trimmed.toLowerCase() === "n/a") {
    return null
  }
  const ratio = trimmed.match(/^1\s*:\s*(\d+(?:\.\d+)?)$/i)
  if (ratio?.[1]) {
    const denom = Number(ratio[1])
    return denom > 0 ? 1 / denom : null
  }
  const percent = trimmed.match(/^(\d+(?:\.\d+)?)\s*%$/)
  if (percent?.[1]) {
    return Number(percent[1]) / 100
  }
  const direct = Number(trimmed.replace(/,/g, ""))
  return Number.isFinite(direct) ? direct : null
}

export function readPostmasterCredentials(
  env: ProviderMetricsPullEnv
): PostmasterCredentials | null {
  const clientId = env.GOOGLE_POSTMASTER_CLIENT_ID?.trim() ?? ""
  const clientSecret = env.GOOGLE_POSTMASTER_CLIENT_SECRET?.trim() ?? ""
  const refreshToken = env.GOOGLE_POSTMASTER_REFRESH_TOKEN?.trim() ?? ""
  if (clientId === "" || clientSecret === "" || refreshToken === "") {
    return null
  }
  return { clientId, clientSecret, refreshToken }
}

export function resolveSndsDataUrl(env: ProviderMetricsPullEnv): string | null {
  const full = env.SNDS_DATA_URL?.trim() ?? ""
  if (full !== "") {
    return full
  }
  const key = env.SNDS_KEY?.trim() ?? ""
  if (key === "") {
    return null
  }
  return `${SNDS_DATA_URL_DEFAULT}?key=${encodeURIComponent(key)}`
}

export function resolveSndsIpStatusUrl(
  env: ProviderMetricsPullEnv
): string | null {
  const full = env.SNDS_IP_STATUS_URL?.trim() ?? ""
  if (full !== "") {
    return full
  }
  const key = env.SNDS_KEY?.trim() ?? ""
  if (key === "") {
    return null
  }
  return `${SNDS_IP_STATUS_URL_DEFAULT}?key=${encodeURIComponent(key)}`
}

export function etDateDaysAgo(days: number, now = new Date()): string {
  const d = new Date(now.getTime() - days * 86_400_000)
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d)
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    const next = text[i + 1]
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"'
        i++
        continue
      }
      if (ch === '"') {
        inQuotes = false
        continue
      }
      cell += ch
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === ",") {
      row.push(cell)
      cell = ""
      continue
    }
    if (ch === "\n") {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
      continue
    }
    if (ch === "\r") {
      continue
    }
    cell += ch
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""))
}

function headerIndex(headers: string[], ...names: string[]): number {
  const lowered = headers.map((h) => h.trim().toLowerCase())
  for (const name of names) {
    const idx = lowered.indexOf(name.toLowerCase())
    if (idx >= 0) {
      return idx
    }
  }
  return -1
}

function looksLikeIpv4(value: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value.trim())
}

export function dayFromActivityPeriod(
  raw: string | undefined,
  fallbackDay: string
): string {
  if (!raw) {
    return fallbackDay
  }
  const match = raw.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (!match) {
    return fallbackDay
  }
  const month = match[1]!.padStart(2, "0")
  const day = match[2]!.padStart(2, "0")
  const year = match[3]!
  return `${year}-${month}-${day}`
}

export function sndsCsvToMetricRows(input: {
  csvText: string
  fallbackDay: string
  sourceReportId: string
  version: number
}): ProviderMetricInsertRow[] {
  const table = parseCsv(input.csvText)
  if (table.length < 2) {
    return []
  }
  const headers = table[0] ?? []
  const ipIdx = headerIndex(headers, "IP Address", "IP")
  const periodIdx = headerIndex(headers, "Activity Period")
  const complaintIdx = headerIndex(headers, "Complaint Rate")
  const trapIdx = headerIndex(headers, "Trap Hits", "Trap Message Hits")
  const filterIdx = headerIndex(headers, "Filter Result")
  if (ipIdx < 0) {
    return []
  }

  const rows: ProviderMetricInsertRow[] = []
  for (const cells of table.slice(1)) {
    const ip = cells[ipIdx]?.trim() ?? ""
    if (ip === "") {
      continue
    }
    const day = dayFromActivityPeriod(cells[periodIdx], input.fallbackDay)
    const base = {
      day,
      provider: "snds",
      target: ip,
      source_report_id: input.sourceReportId,
      version: input.version,
    }
    const complaint = parseComplaintRate(cells[complaintIdx])
    if (complaint != null) {
      rows.push({ ...base, metric: "complaint_rate", value: complaint })
    }
    const traps = Number((cells[trapIdx] ?? "").replace(/,/g, ""))
    if (Number.isFinite(traps)) {
      rows.push({ ...base, metric: "trap_hits", value: traps })
    }
    const filter = sndsFilterResultToValue(cells[filterIdx])
    if (filter != null) {
      rows.push({ ...base, metric: "filter_result", value: filter })
    }
  }
  return rows
}

export function sndsIpStatusCsvToMetricRows(input: {
  csvText: string
  day: string
  sourceReportId: string
  version: number
}): ProviderMetricInsertRow[] {
  const table = parseCsv(input.csvText)
  if (table.length === 0) {
    return []
  }

  const first = table[0] ?? []
  const firstCell = first[0]?.trim() ?? ""
  const hasHeader =
    firstCell.toLowerCase().includes("ip") && !looksLikeIpv4(firstCell)
  const dataRows = hasHeader ? table.slice(1) : table
  const headers = hasHeader ? first : ["IP Address", "Status"]
  const ipIdx = headerIndex(headers, "IP Address", "IP")
  const effectiveIpIdx = ipIdx >= 0 ? ipIdx : 0

  const rows: ProviderMetricInsertRow[] = []
  for (const cells of dataRows) {
    const ip = cells[effectiveIpIdx]?.trim() ?? ""
    if (ip === "" || !looksLikeIpv4(ip)) {
      continue
    }
    rows.push({
      day: input.day,
      provider: "snds",
      target: ip,
      metric: "ip_status",
      value: 1,
      source_report_id: input.sourceReportId,
      version: input.version,
    })
  }
  return rows
}

async function fetchWithTimeout(
  fetchImpl: MetricsFetch,
  url: string,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function isClientErrorStatus(status: number): boolean {
  return status >= 400 && status < 500
}

async function markProviderCredentialsInvalid(
  db: Database,
  provider: ProviderMetricsProviderKey,
  status: number,
  now: Date
): Promise<void> {
  await openAlert(db, {
    type: PROVIDER_CREDENTIALS_INVALID_ALERT_TYPE,
    severity: "warning",
    dedupeKey: providerCredsAlertDedupeKey(provider),
    payload: {
      provider,
      http_status: status,
    },
    now,
    refreshPayload: true,
  })
  await recordIntegrationResult(db, {
    name: provider,
    ok: false,
    error: `${provider} credentials rejected (${String(status)})`,
    now,
  })
}

async function markProviderSuccess(
  db: Database,
  provider: ProviderMetricsProviderKey,
  now: Date
): Promise<void> {
  await closeAlert(db, {
    type: PROVIDER_CREDENTIALS_INVALID_ALERT_TYPE,
    dedupeKey: providerCredsAlertDedupeKey(provider),
    now,
  })
  await recordIntegrationResult(db, {
    name: provider,
    ok: true,
    now,
  })
}

async function markProviderTransientFailure(
  db: Database,
  provider: ProviderMetricsProviderKey,
  message: string,
  now: Date
): Promise<void> {
  await recordIntegrationResult(db, {
    name: provider,
    ok: false,
    error: message,
    now,
  })
}

async function refreshAccessToken(
  credentials: PostmasterCredentials,
  fetchImpl: MetricsFetch
): Promise<{ token: string } | { status: number }> {
  const body = new URLSearchParams({
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
    refresh_token: credentials.refreshToken,
    grant_type: "refresh_token",
  })
  const response = await fetchWithTimeout(fetchImpl, POSTMASTER_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  })
  if (!response.ok) {
    return { status: response.status }
  }
  const json = (await response.json()) as { access_token?: string }
  const token = json.access_token?.trim() ?? ""
  if (token === "") {
    throw new Error("Postmaster token refresh returned no access_token")
  }
  return { token }
}

async function pullGooglePostmaster(input: {
  db: Database
  env: ProviderMetricsPullEnv
  fetchImpl: MetricsFetch
  day: string
  sourceReportId: string
  version: number
  now: Date
}): Promise<{
  domains: number
  rows: ProviderMetricInsertRow[]
  skipped: boolean
  domainError?: PostmasterHttpError
}> {
  const logger = getContextLogger()
  const credentials = readPostmasterCredentials(input.env)
  if (!credentials) {
    logger.info(
      { event: "provider_metrics_pull.google_skipped_no_credentials" },
      "Skipping Postmaster pull; credentials not configured"
    )
    return { domains: 0, rows: [], skipped: true }
  }

  const verified = await input.db
    .select({ name: domain.name })
    .from(domain)
    .where(eq(domain.status, "verified"))

  if (verified.length === 0) {
    logger.info(
      { event: "provider_metrics_pull.google_no_verified_domains" },
      "No verified domains for Postmaster pull"
    )
    return { domains: 0, rows: [], skipped: false }
  }

  const tokenResult = await refreshAccessToken(credentials, input.fetchImpl)
  if ("status" in tokenResult) {
    if ([400, 401, 403].includes(tokenResult.status)) {
      await markProviderCredentialsInvalid(
        input.db,
        GOOGLE_POSTMASTER_INTEGRATION,
        tokenResult.status,
        input.now
      )
      throw new UnrecoverableError(
        `Postmaster token refresh failed (${String(tokenResult.status)})`
      )
    }
    await markProviderTransientFailure(
      input.db,
      GOOGLE_POSTMASTER_INTEGRATION,
      `Postmaster token refresh failed (${String(tokenResult.status)})`,
      input.now
    )
    throw new Error(
      `Postmaster token refresh failed (${String(tokenResult.status)})`
    )
  }

  const rows: ProviderMetricInsertRow[] = []
  let domainError: PostmasterHttpError | undefined
  for (const row of verified) {
    try {
      rows.push(
        ...(await queryPostmaster({
          domainName: row.name,
          day: input.day,
          sourceReportId: input.sourceReportId,
          version: input.version,
          accessToken: tokenResult.token,
          fetchImpl: input.fetchImpl,
        }))
      )
    } catch (error) {
      if (
        error instanceof PostmasterHttpError &&
        [403, 404].includes(error.status)
      ) {
        // Hub DNS verification does not imply Postmaster access to this domain.
        domainError ??= error
        logger.warn(
          {
            event: "provider_metrics_pull.google_domain_unavailable",
            domain: row.name,
            status: error.status,
          },
          "Postmaster domain unavailable"
        )
        continue
      }
      if (error instanceof PostmasterHttpError && error.status === 401) {
        await markProviderCredentialsInvalid(
          input.db,
          GOOGLE_POSTMASTER_INTEGRATION,
          error.status,
          input.now
        )
        throw new UnrecoverableError(error.message)
      }
      await markProviderTransientFailure(
        input.db,
        GOOGLE_POSTMASTER_INTEGRATION,
        error instanceof PostmasterHttpError
          ? error.message
          : `Postmaster query failed for ${row.name}`,
        input.now
      )
      throw error
    }
  }

  if (domainError) {
    await markProviderTransientFailure(
      input.db,
      GOOGLE_POSTMASTER_INTEGRATION,
      domainError.message,
      input.now
    )
  }
  return { domains: verified.length, rows, skipped: false, domainError }
}

async function pullSnds(input: {
  db: Database
  env: ProviderMetricsPullEnv
  fetchImpl: MetricsFetch
  day: string
  sourceReportId: string
  version: number
  now: Date
}): Promise<{
  ips: number
  rows: ProviderMetricInsertRow[]
  skipped: boolean
}> {
  const logger = getContextLogger()
  const dataUrl = resolveSndsDataUrl(input.env)
  if (!dataUrl) {
    logger.info(
      { event: "provider_metrics_pull.snds_skipped_no_credentials" },
      "Skipping SNDS pull; SNDS_KEY / SNDS_DATA_URL not configured"
    )
    return { ips: 0, rows: [], skipped: true }
  }

  const dataResponse = await fetchWithTimeout(input.fetchImpl, dataUrl)
  if (!dataResponse.ok) {
    if (isClientErrorStatus(dataResponse.status)) {
      await markProviderCredentialsInvalid(
        input.db,
        SNDS_INTEGRATION,
        dataResponse.status,
        input.now
      )
      throw new UnrecoverableError(
        `SNDS data fetch failed (${String(dataResponse.status)})`
      )
    }
    await markProviderTransientFailure(
      input.db,
      SNDS_INTEGRATION,
      `SNDS data fetch failed (${String(dataResponse.status)})`,
      input.now
    )
    throw new Error(`SNDS data fetch failed (${String(dataResponse.status)})`)
  }

  const csvText = await dataResponse.text()
  const rows = sndsCsvToMetricRows({
    csvText,
    fallbackDay: input.day,
    sourceReportId: input.sourceReportId,
    version: input.version,
  })

  const ipStatusUrl = resolveSndsIpStatusUrl(input.env)
  if (ipStatusUrl) {
    const statusResponse = await fetchWithTimeout(input.fetchImpl, ipStatusUrl)
    if (!statusResponse.ok) {
      if (isClientErrorStatus(statusResponse.status)) {
        await markProviderCredentialsInvalid(
          input.db,
          SNDS_INTEGRATION,
          statusResponse.status,
          input.now
        )
        throw new UnrecoverableError(
          `SNDS IP status fetch failed (${String(statusResponse.status)})`
        )
      }
      await markProviderTransientFailure(
        input.db,
        SNDS_INTEGRATION,
        `SNDS IP status fetch failed (${String(statusResponse.status)})`,
        input.now
      )
      throw new Error(
        `SNDS IP status fetch failed (${String(statusResponse.status)})`
      )
    }
    const statusText = await statusResponse.text()
    rows.push(
      ...sndsIpStatusCsvToMetricRows({
        csvText: statusText,
        day: input.day,
        sourceReportId: input.sourceReportId,
        version: input.version,
      })
    )
  }

  const ips = new Set(rows.map((row) => row.target)).size
  return { ips, rows, skipped: false }
}

async function pullHubFblAggregates(input: {
  db: Database
  day: string
  sourceReportId: string
  version: number
}): Promise<{
  yahoo: ProviderMetricInsertRow[]
  jmrp: ProviderMetricInsertRow[]
}> {
  const { start, endExclusive: end } = getEtDayRange(input.day)

  const reportCounts = await input.db
    .select({
      provider: providerReport.provider,
      count: sql<number>`count(*)::int`,
    })
    .from(providerReport)
    .where(
      and(
        sql`${providerReport.parsed}->>'kind' = 'arf'`,
        sql`lower(${providerReport.parsed}->>'feedback_type') = 'abuse'`,
        gte(providerReport.receivedAt, start),
        lt(providerReport.receivedAt, end)
      )
    )
    .groupBy(providerReport.provider)

  const feedbackCounts = await input.db
    .select({
      provider: feedbackItem.provider,
      count: sql<number>`count(*)::int`,
    })
    .from(feedbackItem)
    .where(
      and(
        eq(feedbackItem.source, "provider_fbl"),
        gte(feedbackItem.createdAt, start),
        lt(feedbackItem.createdAt, end)
      )
    )
    .groupBy(feedbackItem.provider)

  let yahooComplaints = 0
  let jmrpComplaints = 0
  for (const row of reportCounts) {
    if (row.provider === "yahoo") {
      yahooComplaints += Number(row.count)
    }
    if (row.provider === "jmrp") {
      jmrpComplaints += Number(row.count)
    }
  }
  for (const row of feedbackCounts) {
    const provider = (row.provider ?? "").toLowerCase()
    if (provider === "yahoo") {
      yahooComplaints += Number(row.count)
    }
    if (
      provider === "jmrp" ||
      provider === "microsoft" ||
      provider === "outlook"
    ) {
      jmrpComplaints += Number(row.count)
    }
  }

  const yahoo: ProviderMetricInsertRow[] = []
  const jmrp: ProviderMetricInsertRow[] = []

  if (yahooComplaints > 0) {
    yahoo.push({
      day: input.day,
      provider: "yahoo",
      target: "hub",
      metric: "complaint_reports",
      value: yahooComplaints,
      source_report_id: input.sourceReportId,
      version: input.version,
    })
  }

  if (jmrpComplaints > 0) {
    jmrp.push({
      day: input.day,
      provider: "jmrp",
      target: "hub",
      metric: "junk_reports",
      value: jmrpComplaints,
      source_report_id: input.sourceReportId,
      version: input.version,
    })
  }

  return { yahoo, jmrp }
}

export async function processProviderMetricsPull(options: {
  db: Database
  env: ProviderMetricsPullEnv
  fetchImpl?: MetricsFetch
  now?: Date
  insertRows?: (rows: ProviderMetricInsertRow[]) => Promise<void>
}): Promise<ProviderMetricsPullResult> {
  const logger = getContextLogger()
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? new Date()
  const day = etDateDaysAgo(2, now)
  const sourceReportId = randomUUID()
  const version = Date.now()

  const input = {
    db: options.db,
    env: options.env,
    fetchImpl,
    day,
    sourceReportId,
    version,
    now,
  }
  const [googlePull, sndsPull, hubPull] = await Promise.allSettled([
    pullGooglePostmaster(input),
    pullSnds(input),
    pullHubFblAggregates(input),
  ])
  const allRows: ProviderMetricInsertRow[] = []
  if (googlePull.status === "fulfilled") allRows.push(...googlePull.value.rows)
  if (sndsPull.status === "fulfilled") allRows.push(...sndsPull.value.rows)
  if (hubPull.status === "fulfilled")
    allRows.push(...hubPull.value.yahoo, ...hubPull.value.jmrp)
  const insert =
    options.insertRows ??
    ((rows) => clickhouseInsert(PROVIDER_METRICS_TABLE, rows))
  if (allRows.length > 0) await insert(allRows)
  if (
    googlePull.status === "fulfilled" &&
    googlePull.value.domains > 0 &&
    !googlePull.value.domainError
  ) {
    await markProviderSuccess(options.db, GOOGLE_POSTMASTER_INTEGRATION, now)
  }
  if (sndsPull.status === "fulfilled" && !sndsPull.value.skipped) {
    await markProviderSuccess(options.db, SNDS_INTEGRATION, now)
  }
  if (hubPull.status === "rejected") throw hubPull.reason
  if (googlePull.status === "rejected") throw googlePull.reason
  if (sndsPull.status === "rejected") throw sndsPull.reason
  if (googlePull.value.domainError) throw googlePull.value.domainError
  const google = googlePull.value
  const snds = sndsPull.value
  const hub = hubPull.value

  const result: ProviderMetricsPullResult = {
    google: {
      domains: google.domains,
      rows: google.rows.length,
      skipped: google.skipped,
    },
    snds: {
      ips: snds.ips,
      rows: snds.rows.length,
      skipped: snds.skipped,
    },
    yahoo: {
      rows: hub.yahoo.length,
      skipped: false,
    },
    jmrp: {
      rows: hub.jmrp.length,
      skipped: false,
    },
    rows: allRows.length,
  }

  logger.info(
    {
      event: "provider_metrics_pull.completed",
      day,
      ...result,
    },
    "Provider metrics pull completed"
  )

  return result
}
