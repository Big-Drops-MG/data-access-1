import { asc, eq } from "drizzle-orm"

import { emailCategory, frequencyRule } from "@workspace/db"
import { getDb, type Database } from "@workspace/db/client"
import { AppError, isUniqueViolation } from "@workspace/shared"

import type {
  CreateEmailCategoryInput,
  UpdateEmailCategoryInput,
} from "./schemas"
import {
  serializeEmailCategory,
  serializeFrequencyRule,
  type EmailCategoryJson,
  type FrequencyRuleJson,
} from "./serialize"

export async function listEmailCategories(db: Database = getDb()): Promise<{
  data: EmailCategoryJson[]
  frequency_rules: FrequencyRuleJson[]
}> {
  const [categories, rules] = await Promise.all([
    db
      .select()
      .from(emailCategory)
      .where(eq(emailCategory.isActive, true))
      .orderBy(asc(emailCategory.key)),
    db.select().from(frequencyRule).orderBy(asc(frequencyRule.kind)),
  ])

  return {
    data: categories.map(serializeEmailCategory),
    frequency_rules: rules.map(serializeFrequencyRule),
  }
}

export async function createEmailCategory(
  input: CreateEmailCategoryInput,
  actorUserId: string,
  db: Database = getDb()
): Promise<EmailCategoryJson> {
  try {
    const [created] = await db
      .insert(emailCategory)
      .values({
        key: input.key,
        name: input.name,
        description: input.description?.trim() || null,
        kind: input.kind,
        defaultOptedIn: input.default_opted_in,
        isActive: input.is_active,
        createdBy: actorUserId,
      })
      .returning()

    if (!created) {
      throw AppError.internal([
        { path: "key", message: "Failed to create email category" },
      ])
    }
    return serializeEmailCategory(created)
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw AppError.conflict([
        { path: "key", message: `Category key "${input.key}" already exists` },
      ])
    }
    throw error
  }
}

export async function updateEmailCategory(
  id: string,
  input: UpdateEmailCategoryInput,
  db: Database = getDb()
): Promise<EmailCategoryJson> {
  const updates: Partial<typeof emailCategory.$inferInsert> = {
    updatedAt: new Date(),
  }
  if (input.name !== undefined) {
    updates.name = input.name
  }
  if (input.description !== undefined) {
    updates.description = input.description?.trim() || null
  }
  if (input.kind !== undefined) {
    updates.kind = input.kind
  }
  if (input.default_opted_in !== undefined) {
    updates.defaultOptedIn = input.default_opted_in
  }
  if (input.is_active !== undefined) {
    updates.isActive = input.is_active
  }

  const [updated] = await db
    .update(emailCategory)
    .set(updates)
    .where(eq(emailCategory.id, id))
    .returning()

  if (!updated) {
    throw AppError.notFound([
      { path: "id", message: "Email category not found" },
    ])
  }
  return serializeEmailCategory(updated)
}
