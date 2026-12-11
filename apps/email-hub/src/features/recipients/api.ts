import { apiJson } from "@/lib/api-client"
import type {
  EmailCategoryJson,
  FrequencyRuleJson,
} from "@/lib/email-categories/serialize"
import type {
  RecipientDetailJson,
  RecipientListItemJson,
} from "@/lib/recipients/serialize"

export type RecipientListItem = RecipientListItemJson
export type RecipientDetail = RecipientDetailJson

export type RecipientStatusCounts = {
  all: number
  active: number
  bounced: number
  unsubscribed: number
}

export const EMPTY_RECIPIENT_STATUS_COUNTS: RecipientStatusCounts = {
  all: 0,
  active: 0,
  bounced: 0,
  unsubscribed: 0,
}

export type RecipientListResponse = {
  data: RecipientListItem[]
  next_cursor: string | null
  status_counts: RecipientStatusCounts
}

export type RecipientListParams = {
  limit?: number
  cursor?: string
  email?: string
  status?: "active" | "bounced"
  unsubscribed?: boolean
  opted_out_category_id?: string
  offer_id?: string
  has_activity?: boolean
  type?: "lead" | "seed"
}

export type EmailCategoriesResponse = {
  data: EmailCategoryJson[]
  frequency_rules: FrequencyRuleJson[]
}

function toSearchParams(params: RecipientListParams = {}): string {
  const search = new URLSearchParams()
  if (params.limit != null) {
    search.set("limit", String(params.limit))
  }
  if (params.cursor) {
    search.set("cursor", params.cursor)
  }
  if (params.email) {
    search.set("email", params.email)
  }
  if (params.status) {
    search.set("status", params.status)
  }
  if (params.unsubscribed) {
    search.set("unsubscribed", "true")
  }
  if (params.opted_out_category_id) {
    search.set("opted_out_category_id", params.opted_out_category_id)
  }
  if (params.offer_id) {
    search.set("offer_id", params.offer_id)
  }
  if (params.has_activity) {
    search.set("has_activity", "true")
  }
  if (params.type) {
    search.set("type", params.type)
  }
  const text = search.toString()
  return text ? `?${text}` : ""
}

export function fetchRecipientsList(
  params: RecipientListParams = {}
): Promise<RecipientListResponse> {
  return apiJson<RecipientListResponse>(
    `/api/recipients${toSearchParams(params)}`
  )
}

export function fetchRecipientDetail(id: string): Promise<RecipientDetail> {
  return apiJson<RecipientDetail>(`/api/recipients/${id}`)
}

export function fetchEmailCategories(): Promise<EmailCategoriesResponse> {
  return apiJson<EmailCategoriesResponse>("/api/email-categories")
}

export type CreateEmailCategoryPayload = {
  key: string
  name: string
  description?: string | null
  kind: EmailCategoryJson["kind"]
  default_opted_in?: boolean
}

export type UpdateEmailCategoryPayload = {
  name?: string
  description?: string | null
  kind?: EmailCategoryJson["kind"]
  default_opted_in?: boolean
  is_active?: boolean
}

export function createEmailCategoryApi(
  payload: CreateEmailCategoryPayload
): Promise<EmailCategoryJson> {
  return apiJson<EmailCategoryJson>("/api/email-categories", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function updateEmailCategoryApi(
  id: string,
  payload: UpdateEmailCategoryPayload
): Promise<EmailCategoryJson> {
  return apiJson<EmailCategoryJson>(`/api/email-categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  })
}

export type RecipientImportInvalidRow = {
  row: number
  column: string
  problem: string
}

export type RecipientImportLatest = {
  upload_id: string
  completed_at: string
  rows_read: number
  added: number
  updated: number
  skipped: number
  invalid: number
  invalid_rows: RecipientImportInvalidRow[]
}

export type RecipientImportLatestResponse = {
  data: RecipientImportLatest | null
}

export async function importRecipientsCsv(
  file: File
): Promise<{ upload_id: string }> {
  const body = new FormData()
  body.set("file", file)
  return apiJson<{ upload_id: string }>("/api/recipients/import", {
    method: "POST",
    body,
  })
}

export function fetchLatestRecipientImport(): Promise<RecipientImportLatestResponse> {
  return apiJson<RecipientImportLatestResponse>("/api/recipients/import/latest")
}

export type SeedAccountListItem = {
  id: string
  provider: string
  address: string
  status: "active" | "inactive" | "failed" | "paused"
  last_checked_at: string | null
  created_at: string
  updated_at: string
}

export type SeedAccountsResponse = {
  data: SeedAccountListItem[]
}

export type SeedAccountsImportResult = {
  upserted: number
  addresses: string[]
}

export function fetchSeedAccounts(): Promise<SeedAccountsResponse> {
  return apiJson<SeedAccountsResponse>("/api/seeds")
}

export async function importSeedAccountsJson(
  file: File
): Promise<SeedAccountsImportResult> {
  const body = new FormData()
  body.set("file", file)
  return apiJson<SeedAccountsImportResult>("/api/seeds/import", {
    method: "POST",
    body,
  })
}

export type DigitalBulldogsSyncStatus = {
  configured: boolean
  sync: {
    last_success_at: string | null
    last_attempt_at: string | null
    status: string | null
    last_error: string | null
    consecutive_failures: number
  } | null
}

export type DigitalBulldogsSyncEnqueueResult = {
  queued: boolean
  configured: boolean
}

export function fetchDigitalBulldogsSyncStatus(): Promise<DigitalBulldogsSyncStatus> {
  return apiJson<DigitalBulldogsSyncStatus>("/api/seeds/digital-bulldogs/sync")
}

export function refreshDigitalBulldogsSeeds(): Promise<DigitalBulldogsSyncEnqueueResult> {
  return apiJson<DigitalBulldogsSyncEnqueueResult>(
    "/api/seeds/digital-bulldogs/sync",
    { method: "POST" }
  )
}

export type DigitalBulldogsSeedListItem = {
  id: string
  email: string
  first_name: string | null
  last_name: string | null
  status: "active" | "bounced"
  updated_at: string
}

export type DigitalBulldogsSeedListResponse = {
  data: DigitalBulldogsSeedListItem[]
  next_cursor: string | null
  total: number
  active: number
  bounced: number
}

export function fetchDigitalBulldogsSeedList(input?: {
  limit?: number
  cursor?: string | null
  status?: "active" | "bounced"
}): Promise<DigitalBulldogsSeedListResponse> {
  const params = new URLSearchParams()
  if (input?.limit != null) {
    params.set("limit", String(input.limit))
  }
  if (input?.cursor) {
    params.set("cursor", input.cursor)
  }
  if (input?.status) {
    params.set("status", input.status)
  }
  const query = params.toString()
  return apiJson<DigitalBulldogsSeedListResponse>(
    query
      ? `/api/seeds/digital-bulldogs?${query}`
      : "/api/seeds/digital-bulldogs"
  )
}
