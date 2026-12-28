import type {
  MetricsFetch,
  ProviderMetricInsertRow,
} from "./provider-metrics-pull.js"

type Metric = {
  name: string
  baseMetric: {
    standardMetric: "SPAM_RATE" | "FEEDBACK_LOOP_ID" | "FEEDBACK_LOOP_SPAM_RATE"
  }
  filter?: string
}

type Stat = {
  metric: string
  date: { year: number; month: number; day: number }
  value: {
    floatValue?: number
    doubleValue?: number
    stringList?: { values?: string[] }
    stringValue?: string
  }
}

export class PostmasterHttpError extends Error {
  constructor(
    readonly status: number,
    domain: string
  ) {
    super(`Postmaster domainStats failed for ${domain} (${status})`)
  }
}

function dateParts(date: Date) {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  }
}

export async function queryPostmaster(input: {
  accessToken: string
  domainName: string
  day: string
  fetchImpl: MetricsFetch
  sourceReportId: string
  version: number
}): Promise<ProviderMetricInsertRow[]> {
  const domain = encodeURIComponent(input.domainName)
  const url = `https://gmailpostmastertools.googleapis.com/v2/domains/${domain}/domainStats:query`
  const end = new Date(`${input.day}T00:00:00Z`)
  const start = new Date(end)
  // Re-read the last week for delayed reports. ReplacingMergeTree keys include day.
  start.setUTCDate(start.getUTCDate() - 6)
  const range = { start: dateParts(start), end: dateParts(end) }

  async function query(metricDefinitions: Metric[]) {
    const stats: Stat[] = []
    const seen = new Set<string>()
    let pageToken: string | undefined
    do {
      const response = await input.fetchImpl(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${input.accessToken}`,
          "content-type": "application/json",
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          metricDefinitions,
          timeQuery: { dateRanges: { dateRanges: [range] } },
          aggregationGranularity: "DAILY",
          pageSize: 200,
          pageToken,
        }),
      })
      if (!response.ok) {
        throw new PostmasterHttpError(response.status, input.domainName)
      }
      const page = (await response.json()) as {
        domainStats?: Stat[]
        nextPageToken?: string
      }
      stats.push(...(page.domainStats ?? []))
      pageToken = page.nextPageToken
      if (pageToken) {
        if (seen.has(pageToken))
          throw new Error("Repeated Postmaster page token")
        seen.add(pageToken)
      }
    } while (pageToken)
    return stats
  }

  const rows: ProviderMetricInsertRow[] = []
  function append(stat: Stat, feedbackId?: string) {
    const rate = stat.value.floatValue ?? stat.value.doubleValue
    if (rate == null || !Number.isFinite(rate) || rate < 0 || rate > 1) {
      throw new Error("Invalid Postmaster spam rate")
    }
    const { year, month, day } = stat.date
    rows.push({
      day: new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10),
      provider: "google_postmaster",
      target: feedbackId
        ? `${input.domainName}/${feedbackId}`
        : input.domainName,
      metric: feedbackId ? "feedback_loop_spam_rate" : "spam_rate",
      value: rate,
      source_report_id: input.sourceReportId,
      version: input.version,
    })
  }

  const stats = await query([
    { name: "spam", baseMetric: { standardMetric: "SPAM_RATE" } },
    { name: "ids", baseMetric: { standardMetric: "FEEDBACK_LOOP_ID" } },
  ])
  const ids = new Set<string>()
  for (const stat of stats) {
    if (stat.metric === "spam") append(stat)
    if (stat.metric !== "ids") continue
    const values = stat.value.stringList?.values ?? [stat.value.stringValue]
    for (const id of values) {
      if (id && /^[a-zA-Z0-9_-]{1,256}$/.test(id)) ids.add(id)
    }
  }

  const identifiers = Array.from(ids)
  for (let i = 0; i < identifiers.length; i += 10) {
    const batch = identifiers.slice(i, i + 10)
    const definitions = batch.map((id, index): Metric => ({
      name: `fbl${index}`,
      baseMetric: { standardMetric: "FEEDBACK_LOOP_SPAM_RATE" },
      filter: `feedback_loop_id = "${id}"`,
    }))
    for (const stat of await query(definitions)) {
      const id = batch[definitions.findIndex((def) => def.name === stat.metric)]
      if (id) append(stat, id)
    }
  }
  return rows
}
