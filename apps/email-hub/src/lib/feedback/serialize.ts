import type { FeedbackItem } from "@workspace/db"

function isoUtc(value: Date): string {
  return value.toISOString()
}

export type FeedbackJson = {
  id: string
  recipient_id: string | null
  email: string | null
  message_id: string | null
  source: FeedbackItem["source"]
  provider: string | null
  classification_id: string | null
  classification_key: string | null
  classification_label: string | null
  status: FeedbackItem["status"]
  reviewing_by: string | null
  locked_at: string | null
  decision: FeedbackItem["decision"] | null
  decided_by: string | null
  decided_at: string | null
  response_payload: Record<string, unknown> | null
  arohaa_submission_id: string | null
  created_at: string
  updated_at: string
}

export type FeedbackDisplayFields = {
  email?: string | null
  classificationKey?: string | null
  classificationLabel?: string | null
}

export type FeedbackClassificationJson = {
  id: string
  key: string
  label: string
}

export function serializeFeedback(
  row: FeedbackItem,
  display: FeedbackDisplayFields = {}
): FeedbackJson {
  return {
    id: row.id,
    recipient_id: row.recipientId,
    email: display.email ?? null,
    message_id: row.messageId,
    source: row.source,
    provider: row.provider,
    classification_id: row.classificationId,
    classification_key: display.classificationKey ?? null,
    classification_label: display.classificationLabel ?? null,
    status: row.status,
    reviewing_by: row.reviewingBy,
    locked_at: row.lockedAt ? isoUtc(row.lockedAt) : null,
    decision: row.decision,
    decided_by: row.decidedBy,
    decided_at: row.decidedAt ? isoUtc(row.decidedAt) : null,
    response_payload: row.responsePayload ?? null,
    arohaa_submission_id: row.arohaaSubmissionId ?? null,
    created_at: isoUtc(row.createdAt),
    updated_at: isoUtc(row.updatedAt),
  }
}

export type FeedbackAnswerRow = {
  key: string
  label: string
  value: string
}

function formatAnswerValue(value: unknown): string {
  if (value == null) {
    return "—"
  }
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry)).join(", ")
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No"
  }
  return String(value)
}

export function feedbackAnswerRows(
  payload: Record<string, unknown> | null | undefined
): FeedbackAnswerRow[] {
  if (!payload) {
    return []
  }
  const answers = payload.answers
  if (Array.isArray(answers)) {
    return answers.map((entry, index) => {
      const row =
        entry && typeof entry === "object"
          ? (entry as Record<string, unknown>)
          : {}
      const key =
        typeof row.key === "string" && row.key.trim()
          ? row.key.trim()
          : `answer_${index + 1}`
      const label =
        typeof row.label === "string" && row.label.trim()
          ? row.label.trim()
          : key
      return {
        key,
        label,
        value: formatAnswerValue(row.value),
      }
    })
  }
  if (answers && typeof answers === "object") {
    return Object.entries(answers as Record<string, unknown>).map(
      ([key, value]) => ({
        key,
        label: key,
        value: formatAnswerValue(value),
      })
    )
  }
  return []
}
