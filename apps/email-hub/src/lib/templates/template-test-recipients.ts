import { and, asc, eq, isNull, sql } from "drizzle-orm"

import { templateTestRecipient } from "@workspace/db"
import { getDb } from "@workspace/db/client"
import { emailSchema } from "@workspace/shared"

export type TemplateEmailType = "thank_you" | "feedback_request" | "engagement"

export type TemplateTestRecipientRow = {
  id: string
  email: string
}

export async function listTemplateTestRecipients(input: {
  emailType: TemplateEmailType
  offerId: string | null
}): Promise<TemplateTestRecipientRow[]> {
  const db = getDb()
  const rows = await db
    .select({
      id: templateTestRecipient.id,
      email: templateTestRecipient.email,
    })
    .from(templateTestRecipient)
    .where(
      input.offerId
        ? and(
            eq(templateTestRecipient.emailType, input.emailType),
            eq(templateTestRecipient.offerId, input.offerId)
          )
        : and(
            eq(templateTestRecipient.emailType, input.emailType),
            isNull(templateTestRecipient.offerId)
          )
    )
    .orderBy(asc(templateTestRecipient.createdAt))
    .limit(200)

  return rows
}

export async function rememberTemplateTestRecipient(input: {
  email: string
  emailType: TemplateEmailType
  offerId: string | null
  userId: string
}): Promise<void> {
  const email = emailSchema.parse(input.email)
  const db = getDb()
  const values = {
    email,
    emailType: input.emailType,
    offerId: input.offerId,
    createdBy: input.userId,
  }

  if (input.offerId) {
    await db
      .insert(templateTestRecipient)
      .values(values)
      .onConflictDoNothing({
        target: [
          templateTestRecipient.emailType,
          templateTestRecipient.offerId,
          templateTestRecipient.email,
        ],
        where: sql`${templateTestRecipient.offerId} IS NOT NULL`,
      })
    return
  }

  await db
    .insert(templateTestRecipient)
    .values(values)
    .onConflictDoNothing({
      target: [templateTestRecipient.emailType, templateTestRecipient.email],
      where: sql`${templateTestRecipient.offerId} IS NULL`,
    })
}
