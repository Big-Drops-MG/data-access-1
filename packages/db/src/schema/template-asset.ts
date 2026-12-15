import { desc, sql } from "drizzle-orm"
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { uuidv7PrimaryKey } from "./columns.js"
import { template } from "./template.js"
import { user } from "./user.js"

export const templateAsset = pgTable(
  "template_asset",
  {
    id: uuidv7PrimaryKey(),
    templateId: uuid("template_id").references(() => template.id, {
      onDelete: "set null",
    }),
    alias: text("alias").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    s3Key: text("s3_key").notNull(),
    publicUrl: text("public_url").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("template_asset_s3_key_unique").on(table.s3Key),
    index("template_asset_created_at_idx").on(desc(table.createdAt)),
    index("template_asset_template_created_at_idx").on(
      table.templateId,
      desc(table.createdAt)
    ),
    check("template_asset_size_positive", sql`${table.sizeBytes} > 0`),
  ]
)

export type TemplateAsset = typeof templateAsset.$inferSelect
export type NewTemplateAsset = typeof templateAsset.$inferInsert
