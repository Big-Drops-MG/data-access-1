import { desc, sql } from "drizzle-orm"
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

export const FBL_MESSAGE_KINDS = ["pending", "inbox", "complaint"] as const

export type FblMessageKind = (typeof FBL_MESSAGE_KINDS)[number]

export const fblMessages = pgTable(
  "fbl_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    receivedAt: timestamp("received_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    kind: text("kind", { enum: FBL_MESSAGE_KINDS })
      .default("pending")
      .notNull(),
    fromAddr: text("from_addr"),
    subject: text("subject"),
    html: text("html"),
    text: text("text"),
    raw: text("raw").notNull(),
    error: text("error"),
  },
  (table) => [
    index("fbl_messages_kind_received_at_idx").on(
      table.kind,
      desc(table.receivedAt)
    ),
    check(
      "fbl_messages_kind_check",
      sql`${table.kind} IN ('pending', 'inbox', 'complaint')`
    ),
  ]
)

export const fblComplaints = pgTable(
  "fbl_complaints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .references(() => fblMessages.id)
      .notNull(),
    feedbackType: text("feedback_type"),
    arrivalDate: text("arrival_date"),
    sourceIp: text("source_ip"),
    reportedDomain: text("reported_domain"),
    dkimDomain: text("dkim_domain"),
    originalMessageId: text("original_message_id"),
    ehId: text("eh_id"),
    suppressedAt: timestamp("suppressed_at", {
      withTimezone: true,
      mode: "date",
    }),
  },
  (table) => [
    index("fbl_complaints_message_id_idx").on(table.messageId),
    index("fbl_complaints_eh_id_idx").on(table.ehId),
  ]
)

export type FblMessage = typeof fblMessages.$inferSelect
export type NewFblMessage = typeof fblMessages.$inferInsert
export type FblComplaint = typeof fblComplaints.$inferSelect
export type NewFblComplaint = typeof fblComplaints.$inferInsert
