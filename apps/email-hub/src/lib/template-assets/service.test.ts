import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Database } from "@workspace/db/client"

const getTemplateAssetStorage = vi.hoisted(() => vi.fn())

vi.mock("./storage", () => ({
  getTemplateAssetStorage,
}))

import {
  createTemplateAsset,
  deleteTemplateAsset,
  listTemplateAssets,
  TEMPLATE_ASSET_MAX_BYTES,
  updateTemplateAssetAlias,
} from "./service"

const actorId = "019a0000-0000-7000-8000-000000000009"
const templateId = "019a0000-0000-7000-8000-0000000000aa"

const pngBytes = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
])
const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

const assetRow = {
  id: "019a0000-0000-7000-8000-000000000001",
  templateId: null,
  alias: "logo",
  fileName: "logo.png",
  contentType: "image/png",
  sizeBytes: pngBytes.length,
  s3Key: "templates/library/019a0000-0000-7000-8000-000000000001.png",
  publicUrl: "http://localhost:3000/api/templates/assets/file/key",
  createdBy: actorId,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}

function imageFile(
  name: string,
  bytes: Uint8Array,
  type = "application/octet-stream"
): File {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new File([copy.buffer], name, { type })
}

function insertedRow(
  values: ReturnType<typeof vi.fn>
): Record<string, unknown> {
  const row = values.mock.calls[0]?.[0]
  if (!row || typeof row !== "object") {
    throw new Error("expected insert values")
  }
  return row as Record<string, unknown>
}

function listDb(rows: unknown[]) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  chain.select = vi.fn(self)
  chain.from = vi.fn(self)
  chain.where = vi.fn(self)
  chain.orderBy = vi.fn(self)
  chain.limit = vi.fn(async () => rows)
  return chain
}

function insertDb(returning: () => Promise<unknown[]>) {
  const values = vi.fn((_row: Record<string, unknown>) => ({
    returning: vi.fn(returning),
  }))
  return { db: { insert: vi.fn(() => ({ values })) }, values }
}

function updateDb(rows: unknown[]) {
  const set = vi.fn(() => ({
    where: vi.fn(() => ({ returning: vi.fn(async () => rows) })),
  }))
  return { db: { update: vi.fn(() => ({ set })) }, set }
}

describe("listTemplateAssets", () => {
  it("filters to one template or the unassigned library", async () => {
    const templateDb = listDb([assetRow])
    await listTemplateAssets(
      { kind: "template", templateId },
      templateDb as never as Database
    )
    expect(templateDb.where).toHaveBeenCalledOnce()

    const libraryDb = listDb([])
    await listTemplateAssets(
      { kind: "library" },
      libraryDb as never as Database
    )
    expect(libraryDb.where).toHaveBeenCalledOnce()
  })

  it("returns serialized assets newest first", async () => {
    const db = listDb([assetRow])
    const result = await listTemplateAssets(undefined, db as never as Database)
    expect(db.where).not.toHaveBeenCalled()
    expect(result.data).toEqual([
      expect.objectContaining({
        id: assetRow.id,
        alias: "logo",
        file_name: "logo.png",
        public_url: assetRow.publicUrl,
        created_at: "2026-01-01T00:00:00.000Z",
      }),
    ])
  })
})

describe("createTemplateAsset", () => {
  const storage = {
    put: vi.fn(async ({ key }: { key: string }) => ({
      key,
      publicUrl: `https://cdn.example/${key}`,
    })),
    delete: vi.fn(async () => undefined),
  }

  beforeEach(() => {
    getTemplateAssetStorage.mockReset()
    getTemplateAssetStorage.mockReturnValue(storage)
    storage.put.mockClear()
    storage.delete.mockClear()
  })

  it("stores a png and inserts a library key", async () => {
    const { db, values } = insertDb(async () => [assetRow])

    const result = await createTemplateAsset(
      {
        file: imageFile("logo.png", pngBytes, "image/png"),
        actorUserId: actorId,
      },
      db as never as Database
    )

    expect(storage.put).toHaveBeenCalledWith(
      expect.objectContaining({
        contentType: "image/png",
        body: Buffer.from(pngBytes),
      })
    )
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        alias: "logo",
        contentType: "image/png",
        templateId: null,
        createdBy: actorId,
      })
    )
    expect(String(insertedRow(values).id)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(String(insertedRow(values).s3Key)).toMatch(
      /^templates\/library\/.+\.png$/
    )
    expect(result.alias).toBe("logo")
  })

  it("uses a template-scoped key and alias override for jpeg", async () => {
    const { db, values } = insertDb(async () => [
      { ...assetRow, contentType: "image/jpeg", alias: "hero" },
    ])

    await createTemplateAsset(
      {
        file: imageFile("photo.jpeg", jpegBytes),
        actorUserId: actorId,
        templateId,
        alias: " hero ",
      },
      db as never as Database
    )

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        alias: "hero",
        contentType: "image/jpeg",
        templateId,
      })
    )
    expect(String(insertedRow(values).s3Key)).toMatch(
      new RegExp(`^templates/${templateId}/.+\\.jpg$`)
    )
  })

  it("rejects an alias that is not a merge-tag name", async () => {
    const { db } = insertDb(async () => [assetRow])

    await expect(
      createTemplateAsset(
        {
          file: imageFile("logo.png", pngBytes, "image/png"),
          actorUserId: actorId,
          alias: "brand-logo",
        },
        db as never as Database
      )
    ).rejects.toMatchObject({ code: "validation_failed" })
  })

  it("rejects empty, oversized, and non-image files", async () => {
    const { db } = insertDb(async () => [assetRow])

    await expect(
      createTemplateAsset(
        {
          file: new File([], "empty.png", { type: "image/png" }),
          actorUserId: actorId,
        },
        db as never as Database
      )
    ).rejects.toMatchObject({ code: "validation_failed" })

    const oversized = new Uint8Array(TEMPLATE_ASSET_MAX_BYTES + 1)
    oversized.fill(0xff)
    oversized[0] = 0xff
    oversized[1] = 0xd8
    oversized[2] = 0xff
    await expect(
      createTemplateAsset(
        {
          file: imageFile("big.jpg", oversized, "image/jpeg"),
          actorUserId: actorId,
        },
        db as never as Database
      )
    ).rejects.toMatchObject({ code: "validation_failed" })

    await expect(
      createTemplateAsset(
        {
          file: imageFile(
            "notes.txt",
            new TextEncoder().encode("hello"),
            "text/plain"
          ),
          actorUserId: actorId,
        },
        db as never as Database
      )
    ).rejects.toMatchObject({ code: "validation_failed" })
  })

  it("deletes the stored object when the insert returns no row", async () => {
    const { db } = insertDb(async () => [])

    await expect(
      createTemplateAsset(
        {
          file: imageFile("logo.png", pngBytes, "image/png"),
          actorUserId: actorId,
        },
        db as never as Database
      )
    ).rejects.toMatchObject({ code: "internal" })

    expect(storage.delete).toHaveBeenCalled()
  })
})

describe("updateTemplateAssetAlias", () => {
  it("updates the alias", async () => {
    const { db, set } = updateDb([{ ...assetRow, alias: "banner" }])

    const result = await updateTemplateAssetAlias(
      assetRow.id,
      "banner",
      db as never as Database
    )

    expect(set).toHaveBeenCalledWith({ alias: "banner" })
    expect(result.alias).toBe("banner")
  })

  it("returns not found when no row matches", async () => {
    const { db } = updateDb([])

    await expect(
      updateTemplateAssetAlias(assetRow.id, "banner", db as never as Database)
    ).rejects.toMatchObject({ code: "not_found" })
  })
})

describe("deleteTemplateAsset", () => {
  const storage = {
    put: vi.fn(),
    delete: vi.fn(async () => undefined),
  }

  beforeEach(() => {
    getTemplateAssetStorage.mockReset()
    getTemplateAssetStorage.mockReturnValue(storage)
    storage.delete.mockClear()
  })

  it("deletes storage then the database row", async () => {
    const where = vi.fn()
    const db = {
      select: vi.fn(() => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        chain.from = vi.fn(self)
        chain.where = vi.fn(self)
        chain.limit = vi.fn(async () => [assetRow])
        return chain
      }),
      delete: vi.fn(() => ({ where })),
    }

    await deleteTemplateAsset(assetRow.id, db as never as Database)

    expect(storage.delete).toHaveBeenCalledWith(assetRow.s3Key)
    expect(db.delete).toHaveBeenCalled()
    expect(where).toHaveBeenCalled()
  })

  it("returns not found when the asset is missing", async () => {
    const db = {
      select: vi.fn(() => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        chain.from = vi.fn(self)
        chain.where = vi.fn(self)
        chain.limit = vi.fn(async () => [])
        return chain
      }),
      delete: vi.fn(),
    }

    await expect(
      deleteTemplateAsset(assetRow.id, db as never as Database)
    ).rejects.toMatchObject({ code: "not_found" })
    expect(db.delete).not.toHaveBeenCalled()
  })
})
