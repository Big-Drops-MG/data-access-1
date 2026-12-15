import { sql } from "drizzle-orm"
import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { citext, uuidv7PrimaryKey } from "./columns.js"
import { emailType } from "./email-type.js"
import { offer } from "./offer.js"
import { user } from "./user.js"

export const templateTestRecipient = pgTable(
  "template_test_recipient",
  {
    id: uuidv7PrimaryKey(),
    email: citext("email").notNull(),
    emailType: emailType("email_type").notNull(),
    offerId: uuid("offer_id").references(() => offer.id, {
      onDelete: "cascade",
    }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("template_test_recipient_offer_email_unique")
      .on(table.emailType, table.offerId, table.email)
      .where(sql`${table.offerId} IS NOT NULL`),
    uniqueIndex("template_test_recipient_default_email_unique")
      .on(table.emailType, table.email)
      .where(sql`${table.offerId} IS NULL`),
    index("template_test_recipient_lookup_idx").on(
      table.emailType,
      table.offerId,
      table.createdAt
    ),
  ]
)

export type TemplateTestRecipient = typeof templateTestRecipient.$inferSelect
export type NewTemplateTestRecipient = typeof templateTestRecipient.$inferInsert
