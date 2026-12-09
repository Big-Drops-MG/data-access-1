import { eq } from "drizzle-orm"

import {
  emailCategory,
  message,
  offer,
  recipient,
  template,
  templateVersion,
} from "@workspace/db"
import { getDb } from "@workspace/db/client"

export type UnsubscribeContext = {
  offerName: string | null
  categoryKey: string | null
  categoryName: string | null
}

export async function loadOfferUnsubscribeContext(
  recipientId: string,
  offerId: string
): Promise<UnsubscribeContext | null> {
  const db = getDb()
  const [recipientRow] = await db
    .select({ id: recipient.id })
    .from(recipient)
    .where(eq(recipient.id, recipientId))
    .limit(1)
  if (!recipientRow) {
    return null
  }
  const [offerRow] = await db
    .select({ name: offer.name })
    .from(offer)
    .where(eq(offer.id, offerId))
    .limit(1)
  if (!offerRow) {
    return null
  }
  return {
    offerName: offerRow.name,
    categoryKey: null,
    categoryName: null,
  }
}

export async function loadUnsubscribeContext(
  messageId: string
): Promise<UnsubscribeContext | null> {
  const db = getDb()
  const [row] = await db
    .select({
      offerName: offer.name,
      categoryKey: emailCategory.key,
      categoryName: emailCategory.name,
    })
    .from(message)
    .innerJoin(
      templateVersion,
      eq(templateVersion.id, message.templateVersionId)
    )
    .innerJoin(template, eq(template.id, templateVersion.templateId))
    .innerJoin(emailCategory, eq(emailCategory.id, template.categoryId))
    .leftJoin(offer, eq(offer.id, message.offerId))
    .where(eq(message.id, messageId))
    .limit(1)

  return row ?? null
}
