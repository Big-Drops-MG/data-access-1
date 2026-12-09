import { sql } from "drizzle-orm"
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { uuidv7PrimaryKey } from "./columns.js"

import { emailCategory } from "./email-category.js"
import { emailType } from "./email-type.js"
import { offer, offerUnsubscribeMode } from "./offer.js"
import { sender } from "./sender.js"
import { templateVersion } from "./template.js"
import { user } from "./user.js"

export const sendStatus = pgEnum("send_status", [
  "draft",
  "scheduled",
  "queued",
  "dispatching",
  "completed",
  "cancelled",
  "failed",
])

export const sendAudienceScope = pgEnum("send_audience_scope", [
  "lead",
  "seed",
  "both",
])

export const sendVolumeMode = pgEnum("send_volume_mode", [
  "percent",
  "absolute",
])

export type SendCustomHeader = {
  name: string
  value: string
}

export const send = pgTable(
  "send",
  {
    id: uuidv7PrimaryKey(),
    name: text("name").notNull(),
    emailType: emailType("email_type").notNull(),
    templateVersionId: uuid("template_version_id")
      .notNull()
      .references(() => templateVersion.id, { onDelete: "restrict" }),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => sender.id, { onDelete: "restrict" }),
    offerId: uuid("offer_id").references(() => offer.id, {
      onDelete: "restrict",
    }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => emailCategory.id, { onDelete: "restrict" }),
    scheduledFor: timestamp("scheduled_for", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    audienceScope: sendAudienceScope("audience_scope")
      .notNull()
      .default("lead"),
    volumeMode: sendVolumeMode("volume_mode").notNull().default("percent"),
    volumeValue: integer("volume_value").notNull().default(100),
    seedVolumeMode: sendVolumeMode("seed_volume_mode"),
    seedVolumeValue: integer("seed_volume_value"),
    unsubscribeMode: offerUnsubscribeMode("unsubscribe_mode"),
    customUnsubscribeUrl: text("custom_unsubscribe_url"),
    customHeaders: jsonb("custom_headers")
      .$type<SendCustomHeader[]>()
      .notNull()
      .default([]),
    status: sendStatus("status").notNull(),
    dispatchStartedAt: timestamp("dispatch_started_at", {
      withTimezone: true,
      mode: "date",
    }),
    completedAt: timestamp("completed_at", {
      withTimezone: true,
      mode: "date",
    }),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("send_status_scheduled_for_idx").on(table.status, table.scheduledFor),
    index("send_category_id_idx").on(table.categoryId),
    check("send_version_positive", sql`${table.version} > 0`),
    check("send_volume_value_positive", sql`${table.volumeValue} > 0`),
    check(
      "send_volume_percent_max",
      sql`${table.volumeMode} <> 'percent' OR ${table.volumeValue} <= 100`
    ),
    check(
      "send_seed_volume_value_positive",
      sql`${table.seedVolumeValue} IS NULL OR ${table.seedVolumeValue} > 0`
    ),
    check(
      "send_seed_volume_percent_max",
      sql`${table.seedVolumeMode} IS NULL OR ${table.seedVolumeMode} <> 'percent' OR ${table.seedVolumeValue} <= 100`
    ),
    check(
      "send_seed_volume_both_required",
      sql`(${table.audienceScope} <> 'both' AND ${table.seedVolumeMode} IS NULL AND ${table.seedVolumeValue} IS NULL) OR (${table.audienceScope} = 'both' AND ${table.seedVolumeMode} IS NOT NULL AND ${table.seedVolumeValue} IS NOT NULL)`
    ),
  ]
)

export type Send = typeof send.$inferSelect
