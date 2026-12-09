import { desc, isNotNull } from "drizzle-orm"

import { feedbackItem } from "@workspace/db"
import { getDb } from "@workspace/db/client"

import { handler } from "@/lib/handler"
import { requireTemplatesStaffAccess } from "@/lib/templates/staff-access"

const MERGE_TAG_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

function collectAnswerKeys(payload: unknown, keys: Set<string>): void {
  if (!payload || typeof payload !== "object") {
    return
  }
  const record = payload as Record<string, unknown>
  const answers = record.answers
  if (Array.isArray(answers)) {
    for (const entry of answers) {
      if (entry && typeof entry === "object") {
        const key = (entry as Record<string, unknown>).key
        if (typeof key === "string" && MERGE_TAG_KEY_PATTERN.test(key)) {
          keys.add(key)
        }
      }
    }
    return
  }
  if (answers && typeof answers === "object") {
    for (const key of Object.keys(answers as Record<string, unknown>)) {
      if (MERGE_TAG_KEY_PATTERN.test(key)) {
        keys.add(key)
      }
    }
  }
}

/** GET /api/templates/merge-tags — distinct LeadProsper/Arohaa answer keys. */
async function handleGet(request: Request): Promise<Response> {
  await requireTemplatesStaffAccess(request, "GET")
  const db = getDb()
  const rows = await db
    .select({ responsePayload: feedbackItem.responsePayload })
    .from(feedbackItem)
    .where(isNotNull(feedbackItem.arohaaSubmissionId))
    .orderBy(desc(feedbackItem.createdAt))
    .limit(500)

  const keys = new Set<string>()
  for (const row of rows) {
    collectAnswerKeys(row.responsePayload, keys)
  }

  return Response.json({
    data: [...keys].sort((a, b) => a.localeCompare(b)),
  })
}

export const GET = handler(handleGet)
