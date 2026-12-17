import { apiJson, isApiError } from "@/lib/api-client"
import type { OfferListItemJson } from "@/lib/offers/serialize"
import type { SendJson } from "@/lib/sends/serialize"
import type { SenderJson } from "@/lib/senders/serialize"
import type { TemplateJson } from "@/lib/templates/serialize"

export type SendListItem = SendJson
export type SendStatus = SendJson["status"]
export type SendCounts = SendJson["counts"]
export type SendActivity = SendJson["activity"][number]
export type OfferOption = OfferListItemJson

export type SendsListResponse = {
  data: SendListItem[]
  next_cursor: string | null
}

export type SendsListParams = {
  limit?: number
  cursor?: string
  status?: SendStatus
  offer_id?: string
}

function toSearchParams(params: SendsListParams = {}): string {
  const search = new URLSearchParams()
  if (params.limit != null) {
    search.set("limit", String(params.limit))
  }
  if (params.cursor) {
    search.set("cursor", params.cursor)
  }
  if (params.status) {
    search.set("status", params.status)
  }
  if (params.offer_id) {
    search.set("offer_id", params.offer_id)
  }
  const text = search.toString()
  return text ? `?${text}` : ""
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }
}

export function fetchSendsList(
  params: SendsListParams = {}
): Promise<SendsListResponse> {
  return apiJson<SendsListResponse>(`/api/sends${toSearchParams(params)}`)
}

export function fetchSend(id: string): Promise<SendListItem> {
  return apiJson<SendListItem>(`/api/sends/${encodeURIComponent(id)}`)
}

export function fetchOffers(): Promise<{ data: OfferOption[] }> {
  return apiJson<{ data: OfferOption[] }>("/api/offers?status=active&limit=200")
}

export type TemplateRow = TemplateJson
export type SenderRow = SenderJson

export const SEND_OPTIONS_TEMPLATE_PARAMS = {
  status: "active",
  limit: 100,
} as const

export const SEND_OPTIONS_SENDER_PARAMS = {
  status: "active",
  limit: 100,
} as const

export function fetchPublishedTemplateRows(options?: {
  offer_id?: string
}): Promise<{ data: TemplateRow[] }> {
  const search = new URLSearchParams({
    status: SEND_OPTIONS_TEMPLATE_PARAMS.status,
    limit: String(SEND_OPTIONS_TEMPLATE_PARAMS.limit),
  })
  if (options?.offer_id) {
    search.set("offer_id", options.offer_id)
  }
  return apiJson<{ data: TemplateRow[] }>(`/api/templates?${search.toString()}`)
}

export function fetchActiveSenderRows(options?: {
  offer_id?: string
}): Promise<{ data: SenderRow[] }> {
  const search = new URLSearchParams({
    status: SEND_OPTIONS_SENDER_PARAMS.status,
    limit: String(SEND_OPTIONS_SENDER_PARAMS.limit),
  })
  if (options?.offer_id) {
    search.set("offer_id", options.offer_id)
  }
  return apiJson<{ data: SenderRow[] }>(`/api/senders?${search.toString()}`)
}

export type CreateSendInput = {
  name: string
  template_version_id: string
  sender_id: string
  category_id: string
  offer_id: string | null
  scheduled_for: string
  audience_scope: "lead" | "seed" | "both"
  volume_mode: "percent" | "absolute"
  volume_value: number
  seed_volume_mode: "percent" | "absolute" | null
  seed_volume_value: number | null
  unsubscribe_mode?: "optizmo" | "custom" | null
  custom_unsubscribe_url?: string | null
  custom_headers: { name: string; value: string }[]
}

export function createSend(input: CreateSendInput): Promise<SendListItem> {
  return apiJson<SendListItem>("/api/sends", jsonInit("POST", input))
}

export type UpdateSendInput = Partial<CreateSendInput> & { version: number }

export function updateSend(
  id: string,
  input: UpdateSendInput
): Promise<SendListItem> {
  return apiJson<SendListItem>(
    `/api/sends/${encodeURIComponent(id)}`,
    jsonInit("PATCH", input)
  )
}

export function scheduleSend(
  id: string,
  version: number
): Promise<SendListItem> {
  return apiJson<SendListItem>(
    `/api/sends/${encodeURIComponent(id)}/schedule`,
    jsonInit("POST", { version })
  )
}

export type SendFormTestSendResult = {
  results: Array<{
    email: string
    message_id: string
    status: string
    environment: string
  }>
}

export function testSendFromForm(input: {
  template_version_id: string
  offer_id?: string | null
  sender_id?: string | null
  unsubscribe_mode?: "optizmo" | "custom"
  custom_unsubscribe_url?: string | null
  emails: string[]
}): Promise<SendFormTestSendResult> {
  return apiJson<SendFormTestSendResult>(
    "/api/sends/test-send",
    jsonInit("POST", {
      template_version_id: input.template_version_id,
      ...(input.offer_id ? { offer_id: input.offer_id } : {}),
      ...(input.sender_id ? { sender_id: input.sender_id } : {}),
      ...(input.unsubscribe_mode
        ? { unsubscribe_mode: input.unsubscribe_mode }
        : {}),
      ...(input.custom_unsubscribe_url
        ? { custom_unsubscribe_url: input.custom_unsubscribe_url }
        : {}),
      emails: input.emails,
    })
  )
}

export function cancelSend(id: string, version: number): Promise<SendListItem> {
  return apiJson<SendListItem>(
    `/api/sends/${encodeURIComponent(id)}/cancel`,
    jsonInit("POST", { version })
  )
}

export function deleteSend(id: string, version: number): Promise<SendListItem> {
  const search = new URLSearchParams({ version: String(version) })
  return apiJson<SendListItem>(
    `/api/sends/${encodeURIComponent(id)}?${search.toString()}`,
    { method: "DELETE" }
  )
}

/** 409 raised when the send is no longer a draft. */
export function isSendLockedConflict(error: unknown): boolean {
  if (!isApiError(error) || error.status !== 409) {
    return false
  }
  return error.details.some((detail) => detail.path === "status")
}
