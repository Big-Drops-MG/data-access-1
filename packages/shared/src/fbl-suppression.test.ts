import { describe, expect, it, vi } from "vitest"

import { suppressByEhId } from "./fbl-suppression.js"

function makeMockDb(options: {
  matchedRow?: {
    messageId: string
    recipientId: string
    emailHash: string
  } | null
  insertedId?: string | null
}) {
  const selectLimit = vi
    .fn()
    .mockResolvedValue(options.matchedRow ? [options.matchedRow] : [])
  const selectWhere = vi.fn(() => ({ limit: selectLimit }))
  const selectInnerJoin = vi.fn(() => ({ where: selectWhere }))
  const selectFrom = vi.fn(() => ({ innerJoin: selectInnerJoin }))
  const select = vi.fn(() => ({ from: selectFrom }))

  const updateWhere = vi.fn().mockResolvedValue(undefined)
  const updateSet = vi.fn(() => ({ where: updateWhere }))
  const update = vi.fn(() => ({ set: updateSet }))

  const insertReturning = vi
    .fn()
    .mockResolvedValue(options.insertedId ? [{ id: options.insertedId }] : [])
  const insertOnConflict = vi.fn(() => ({ returning: insertReturning }))
  const auditReturning = vi.fn().mockResolvedValue([{ id: "audit-1" }])
  const auditValues = vi.fn(() => ({ returning: auditReturning }))
  let insertCalls = 0
  const insert = vi.fn(() => {
    insertCalls += 1
    if (insertCalls === 1) {
      return {
        values: vi.fn(() => ({ onConflictDoNothing: insertOnConflict })),
      }
    }
    return { values: auditValues }
  })

  return {
    db: { select, update, insert } as never,
    select,
    update,
    insert,
    auditValues,
  }
}

describe("suppressByEhId", () => {
  it("returns suppressed=false without querying postgres for non-UUID ehId", async () => {
    const mock = makeMockDb({})
    const result = await suppressByEhId(mock.db, "test-send-123")

    expect(result).toEqual({
      suppressed: false,
      created: false,
      messageId: null,
      recipientId: null,
    })
    expect(mock.select).not.toHaveBeenCalled()
  })

  it("returns suppressed=false when no message row matches the UUID", async () => {
    const mock = makeMockDb({ matchedRow: null })
    const result = await suppressByEhId(
      mock.db,
      "11111111-1111-4111-8111-111111111111"
    )

    expect(result).toEqual({
      suppressed: false,
      created: false,
      messageId: null,
      recipientId: null,
    })
    expect(mock.update).not.toHaveBeenCalled()
    expect(mock.insert).not.toHaveBeenCalled()
  })

  it("marks message complained, inserts global complaint suppression, and audits on first call", async () => {
    const messageId = "11111111-1111-4111-8111-111111111111"
    const recipientId = "22222222-2222-4222-8222-222222222222"
    const mock = makeMockDb({
      matchedRow: { messageId, recipientId, emailHash: "hash-abc" },
      insertedId: "33333333-3333-4333-8333-333333333333",
    })

    const result = await suppressByEhId(mock.db, messageId, "yahoo-complaint")

    expect(result).toEqual({
      suppressed: true,
      created: true,
      messageId,
      recipientId,
    })
    expect(mock.update).toHaveBeenCalledTimes(1)
    expect(mock.insert).toHaveBeenCalledTimes(2)
    expect(mock.auditValues).toHaveBeenCalledTimes(1)
  })

  it("is idempotent when recipient is already suppressed globally", async () => {
    const messageId = "11111111-1111-4111-8111-111111111111"
    const recipientId = "22222222-2222-4222-8222-222222222222"
    const mock = makeMockDb({
      matchedRow: { messageId, recipientId, emailHash: "hash-abc" },
      insertedId: null,
    })

    const result = await suppressByEhId(mock.db, messageId, "yahoo-complaint")

    expect(result).toEqual({
      suppressed: true,
      created: false,
      messageId,
      recipientId,
    })
    expect(mock.insert).toHaveBeenCalledTimes(1)
    expect(mock.auditValues).not.toHaveBeenCalled()
  })
})
