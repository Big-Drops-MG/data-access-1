import { describe, expect, it, vi } from "vitest"

import type { Database } from "@workspace/db/client"

import {
  createEmailCategory,
  listEmailCategories,
  updateEmailCategory,
} from "./service"

const actorId = "019a0000-0000-7000-8000-000000000009"

const categoryRow = {
  id: "019a0000-0000-7000-8000-000000000001",
  key: "newsletter",
  name: "Newsletter",
  description: "Weekly digest",
  kind: "relationship",
  defaultOptedIn: true,
  isActive: true,
}

function insertDb(returning: () => Promise<unknown[]>) {
  const values = vi.fn(() => ({ returning: vi.fn(returning) }))
  return { db: { insert: vi.fn(() => ({ values })) }, values }
}

function updateDb(rows: unknown[]) {
  const set = vi.fn(() => ({
    where: vi.fn(() => ({ returning: vi.fn(async () => rows) })),
  }))
  return { db: { update: vi.fn(() => ({ set })) }, set }
}

function query(result: unknown) {
  const q: Record<string, unknown> = {}
  const self = () => q
  for (const method of ["select", "from", "where", "orderBy"]) {
    q[method] = vi.fn(self)
  }
  q.then = (
    onFulfilled: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown
  ) => Promise.resolve(result).then(onFulfilled, onRejected)
  return q
}

describe("listEmailCategories", () => {
  it("returns categories and frequency rules", async () => {
    const categories = [
      {
        id: "019a0000-0000-7000-8000-000000000001",
        key: "engagement",
        name: "Engagement",
        description: null,
        kind: "relationship",
        defaultOptedIn: true,
        isActive: true,
      },
    ]
    const rules = [
      {
        id: "019a0000-0000-7000-8000-000000000002",
        kind: "cap",
        categoryId: null,
        maxCount: 3,
        windowDays: 7,
        blocksWithType: null,
        minGapHours: null,
        version: 1,
      },
    ]
    let calls = 0
    const db = {
      select: vi.fn(() => {
        calls += 1
        return query(calls === 1 ? categories : rules)
      }),
    }

    const result = await listEmailCategories(db as never as Database)
    expect(result.data).toEqual([
      expect.objectContaining({ key: "engagement", name: "Engagement" }),
    ])
    expect(result.frequency_rules).toEqual([
      expect.objectContaining({ kind: "cap", max_count: 3, window_days: 7 }),
    ])
  })
})

describe("createEmailCategory", () => {
  it("inserts the category and trims an empty description to null", async () => {
    const { db, values } = insertDb(async () => [
      { ...categoryRow, description: null },
    ])

    const result = await createEmailCategory(
      {
        key: "newsletter",
        name: "Newsletter",
        description: "   ",
        kind: "relationship",
        default_opted_in: false,
        is_active: true,
      },
      actorId,
      db as never as Database
    )

    expect(values).toHaveBeenCalledWith({
      key: "newsletter",
      name: "Newsletter",
      description: null,
      kind: "relationship",
      defaultOptedIn: false,
      isActive: true,
      createdBy: actorId,
    })
    expect(result).toEqual(
      expect.objectContaining({ key: "newsletter", description: null })
    )
  })

  it("maps a duplicate key to a conflict", async () => {
    const { db } = insertDb(async () => {
      throw Object.assign(new Error("duplicate key"), { code: "23505" })
    })

    await expect(
      createEmailCategory(
        {
          key: "newsletter",
          name: "Newsletter",
          kind: "relationship",
          default_opted_in: true,
          is_active: true,
        },
        actorId,
        db as never as Database
      )
    ).rejects.toMatchObject({
      code: "conflict",
      details: [
        { path: "key", message: 'Category key "newsletter" already exists' },
      ],
    })
  })

  it("fails when the insert returns no row", async () => {
    const { db } = insertDb(async () => [])

    await expect(
      createEmailCategory(
        {
          key: "newsletter",
          name: "Newsletter",
          kind: "relationship",
          default_opted_in: true,
          is_active: true,
        },
        actorId,
        db as never as Database
      )
    ).rejects.toMatchObject({ code: "internal" })
  })

  it("rethrows unrelated database errors", async () => {
    const failure = new Error("connection lost")
    const { db } = insertDb(async () => {
      throw failure
    })

    await expect(
      createEmailCategory(
        {
          key: "newsletter",
          name: "Newsletter",
          kind: "relationship",
          default_opted_in: true,
          is_active: true,
        },
        actorId,
        db as never as Database
      )
    ).rejects.toBe(failure)
  })
})

describe("updateEmailCategory", () => {
  it("only sets the provided fields", async () => {
    const { db, set } = updateDb([{ ...categoryRow, name: "Digest" }])

    const result = await updateEmailCategory(
      categoryRow.id,
      {
        name: "Digest",
        description: " Weekly ",
        kind: "transactional",
        default_opted_in: false,
        is_active: false,
      },
      db as never as Database
    )

    expect(set).toHaveBeenCalledWith({
      updatedAt: expect.any(Date),
      name: "Digest",
      description: "Weekly",
      kind: "transactional",
      defaultOptedIn: false,
      isActive: false,
    })
    expect(result).toEqual(expect.objectContaining({ name: "Digest" }))
  })

  it("leaves omitted fields untouched", async () => {
    const { db, set } = updateDb([categoryRow])

    await updateEmailCategory(categoryRow.id, {}, db as never as Database)

    expect(set).toHaveBeenCalledWith({ updatedAt: expect.any(Date) })
  })

  it("returns not found when no row matches", async () => {
    const { db } = updateDb([])

    await expect(
      updateEmailCategory(
        categoryRow.id,
        { name: "Digest" },
        db as never as Database
      )
    ).rejects.toMatchObject({
      code: "not_found",
      details: [{ path: "id", message: "Email category not found" }],
    })
  })
})
