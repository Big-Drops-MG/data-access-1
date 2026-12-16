import { and, desc, eq, isNull } from "drizzle-orm"
import { v7 as uuidv7 } from "uuid"

import { templateAsset } from "@workspace/db"
import { getDb, type Database } from "@workspace/db/client"
import {
  AppError,
  isTemplateAssetAlias,
  sanitizeTemplateAssetAlias,
  uuidSchema,
} from "@workspace/shared"

import { serializeTemplateAsset, type TemplateAssetJson } from "./serialize"
import { getTemplateAssetStorage } from "./storage"

export const TEMPLATE_ASSET_MAX_BYTES = 5 * 1024 * 1024

const ALLOWED_CONTENT_TYPES = new Set(["image/png", "image/jpeg"])

function extensionForContentType(contentType: string): string {
  return contentType === "image/png" ? "png" : "jpg"
}

function resolveAssetAlias(
  alias: string | null | undefined,
  fileName: string
): string {
  const trimmed = alias?.trim()
  if (trimmed) {
    if (!isTemplateAssetAlias(trimmed)) {
      throw AppError.validationFailed([
        {
          path: "alias",
          message: "Alias must be a merge-tag name like brand_logo",
        },
      ])
    }
    return trimmed
  }
  return sanitizeTemplateAssetAlias(fileName)
}

function detectImageContentType(
  bytes: Buffer,
  declaredType: string,
  fileName: string
): "image/png" | "image/jpeg" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png"
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg"
  }
  const lower = fileName.toLowerCase()
  if (declaredType === "image/png" || lower.endsWith(".png")) {
    return null
  }
  if (
    declaredType === "image/jpeg" ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg")
  ) {
    return null
  }
  return null
}

export type TemplateAssetListScope =
  { kind: "template"; templateId: string } | { kind: "library" }

export async function listTemplateAssets(
  scope?: TemplateAssetListScope,
  db: Database = getDb()
): Promise<{ data: TemplateAssetJson[] }> {
  const filter =
    scope?.kind === "template"
      ? eq(templateAsset.templateId, scope.templateId)
      : scope?.kind === "library"
        ? isNull(templateAsset.templateId)
        : undefined

  const query = db.select().from(templateAsset)
  const filtered = filter ? query.where(filter) : query
  const rows = await filtered.orderBy(desc(templateAsset.createdAt)).limit(200)

  return { data: rows.map(serializeTemplateAsset) }
}

export async function createTemplateAsset(
  input: {
    file: File
    actorUserId: string
    templateId?: string | null
    alias?: string | null
  },
  db: Database = getDb()
): Promise<TemplateAssetJson> {
  if (input.file.size <= 0) {
    throw AppError.validationFailed([
      { path: "file", message: "File is empty" },
    ])
  }
  if (input.file.size > TEMPLATE_ASSET_MAX_BYTES) {
    throw AppError.validationFailed([
      { path: "file", message: "Each image must be 5 MB or smaller" },
    ])
  }

  const bytes = Buffer.from(await input.file.arrayBuffer())
  const contentType = detectImageContentType(
    bytes,
    input.file.type,
    input.file.name
  )
  if (!contentType || !ALLOWED_CONTENT_TYPES.has(contentType)) {
    throw AppError.validationFailed([
      { path: "file", message: "Only PNG and JPG images are allowed" },
    ])
  }

  if (input.templateId) {
    uuidSchema.parse(input.templateId)
  }

  const id = uuidv7()
  const extension = extensionForContentType(contentType)
  const key = input.templateId
    ? `templates/${input.templateId}/${id}.${extension}`
    : `templates/library/${id}.${extension}`
  const storage = getTemplateAssetStorage()
  const stored = await storage.put({
    key,
    body: bytes,
    contentType,
  })

  try {
    const [created] = await db
      .insert(templateAsset)
      .values({
        id,
        templateId: input.templateId ?? null,
        alias: resolveAssetAlias(input.alias, input.file.name),
        fileName: input.file.name.slice(0, 255),
        contentType,
        sizeBytes: input.file.size,
        s3Key: stored.key,
        publicUrl: stored.publicUrl,
        createdBy: input.actorUserId,
      })
      .returning()

    if (!created) {
      throw AppError.internal([
        { path: "file", message: "Failed to save template asset" },
      ])
    }
    return serializeTemplateAsset(created)
  } catch (error) {
    await storage.delete(stored.key).catch(() => undefined)
    throw error
  }
}

export async function updateTemplateAssetAlias(
  id: string,
  alias: string,
  db: Database = getDb()
): Promise<TemplateAssetJson> {
  const [updated] = await db
    .update(templateAsset)
    .set({ alias })
    .where(eq(templateAsset.id, id))
    .returning()

  if (!updated) {
    throw AppError.notFound([{ path: "id", message: "Asset not found" }])
  }
  return serializeTemplateAsset(updated)
}

export async function deleteTemplateAsset(
  id: string,
  db: Database = getDb()
): Promise<void> {
  const [existing] = await db
    .select()
    .from(templateAsset)
    .where(eq(templateAsset.id, id))
    .limit(1)

  if (!existing) {
    throw AppError.notFound([{ path: "id", message: "Asset not found" }])
  }

  const storage = getTemplateAssetStorage()
  await storage.delete(existing.s3Key)

  await db.delete(templateAsset).where(and(eq(templateAsset.id, id)))
}
