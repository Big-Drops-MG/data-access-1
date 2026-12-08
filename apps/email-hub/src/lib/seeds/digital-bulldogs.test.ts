import { beforeEach, describe, expect, it, vi } from "vitest"

const getDb = vi.hoisted(() => vi.fn())

vi.mock("@workspace/db/client", () => ({ getDb }))

import { listDigitalBulldogsSeeds } from "./digital-bulldogs"

describe("listDigitalBulldogsSeeds", () => {
  beforeEach(() => {
    getDb.mockReset()
  })

  it("rejects invalid limits", async () => {
    await expect(
      listDigitalBulldogsSeeds({ limit: 0 }, {} as never)
    ).rejects.toMatchObject({ code: "validation_failed" })
  })

  it("returns page, cursor, and counts", async () => {
    const rows = Array.from({ length: 3 }, (_, index) => ({
      id: `00000000-0000-7000-8000-00000000000${index + 1}`,
      email: `seed${index + 1}@example.com`,
      firstName: "Seed",
      lastName: String(index + 1),
      status: "active" as const,
      updatedAt: new Date("2026-12-08T12:00:00.000Z"),
    }))

    const limitChain = {
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          orderBy: vi.fn(() => ({
            limit: vi.fn(async () => rows),
          })),
        })),
      })),
    }
    const countChain = {
      from: vi.fn(() => ({
        where: vi.fn(async () => [{ value: 3 }]),
      })),
    }

    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(limitChain)
        .mockReturnValue(countChain),
    }

    const result = await listDigitalBulldogsSeeds({ limit: 50 }, db as never)
    expect(result.data).toHaveLength(3)
    expect(result.data[0]).toMatchObject({
      email: "seed1@example.com",
      first_name: "Seed",
      last_name: "1",
      status: "active",
    })
    expect(result.next_cursor).toBeNull()
    expect(result.total).toBe(3)
    expect(result.active).toBe(3)
    expect(result.bounced).toBe(3)
  })
})
