import { beforeEach, describe, expect, it, vi } from "vitest"

const recordIntegrationResult = vi.hoisted(() => vi.fn())

vi.mock("./integration-sync-state.js", () => ({
  recordIntegrationResult,
}))

import {
  DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX,
  type DigitalBulldogsClient,
} from "./digital-bulldogs-client.js"
import {
  DIGITAL_BULLDOGS_INTEGRATION_NAME,
  deactivateMissingDigitalBulldogsRecipients,
  digitalBulldogsExternalUserId,
  processDigitalBulldogsSeedSyncJob,
  upsertDigitalBulldogsRecipients,
} from "./digital-bulldogs-seed-sync.js"
import { hashEmail } from "./email.js"

function createDbMock(options?: {
  tagged?: Array<{ id: string; email: string; status: "active" | "bounced" }>
}) {
  const updates: unknown[] = []
  const inserts: unknown[] = []
  const tagged = options?.tagged ?? []

  const db = {
    insert: vi.fn(() => ({
      values: (values: unknown) => {
        inserts.push(values)
        return {
          onConflictDoUpdate: vi.fn(async () => undefined),
        }
      },
    })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(async () => tagged),
      })),
    })),
    update: vi.fn(() => ({
      set: (patch: unknown) => ({
        where: () => ({
          returning: vi.fn(async () => {
            updates.push(patch)
            return tagged
              .filter(
                (row) =>
                  row.status === "active" &&
                  !["keep@example.com"].includes(row.email)
              )
              .map((row) => ({ id: row.id }))
          }),
        }),
      }),
    })),
    transaction: undefined,
  }

  return { db, inserts, updates }
}

describe("digital bulldogs seed sync", () => {
  beforeEach(() => {
    recordIntegrationResult.mockReset()
    recordIntegrationResult.mockResolvedValue({})
  })

  it("builds stable external user ids", () => {
    const email = "seed@example.com"
    expect(digitalBulldogsExternalUserId(email)).toBe(
      `${DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX}${hashEmail(email)}`
    )
  })

  it("upserts recipients with active status and vendor tag", async () => {
    const { db, inserts } = createDbMock()
    const count = await upsertDigitalBulldogsRecipients(db as never, [
      { email: "a@example.com", fullName: "Ada Lovelace" },
      { email: "b@example.com", fullName: null },
    ])
    expect(count).toBe(2)
    expect(inserts[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          email: "a@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
          status: "active",
          externalUserId: digitalBulldogsExternalUserId("a@example.com"),
        }),
      ])
    )
  })

  it("deactivates tagged recipients missing from latest list", async () => {
    const { db, updates } = createDbMock({
      tagged: [
        { id: "1", email: "keep@example.com", status: "active" },
        { id: "2", email: "drop@example.com", status: "active" },
        { id: "3", email: "already@example.com", status: "bounced" },
      ],
    })
    const deactivated = await deactivateMissingDigitalBulldogsRecipients(
      db as never,
      new Set(["keep@example.com"])
    )
    expect(deactivated).toBe(1)
    expect(updates).toEqual([
      { status: "bounced", updatedAt: expect.any(Date) },
    ])
  })

  it("skips when API key is unset", async () => {
    const { db } = createDbMock()
    const result = await processDigitalBulldogsSeedSyncJob(
      { trigger: "manual" },
      { db: db as never, env: {} }
    )
    expect(result).toEqual({
      kind: "skipped_unconfigured",
      fetched: 0,
      upserted: 0,
      deactivated: 0,
    })
    expect(recordIntegrationResult).not.toHaveBeenCalled()
  })

  it("syncs list and records integration success", async () => {
    const { db } = createDbMock({ tagged: [] })
    const client: DigitalBulldogsClient = {
      fetchSeedList: vi.fn(async () => [
        { email: "seed@example.com", fullName: "Seed User" },
      ]),
    }
    const result = await processDigitalBulldogsSeedSyncJob(
      { trigger: "scheduled" },
      {
        db: db as never,
        env: { DIGITAL_BULLDOGS_API_KEY: "secret" },
        client,
      }
    )
    expect(result).toEqual({
      kind: "synced",
      fetched: 1,
      upserted: 1,
      deactivated: 0,
    })
    expect(recordIntegrationResult).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        name: DIGITAL_BULLDOGS_INTEGRATION_NAME,
        ok: true,
      })
    )
  })
})
