import { Readable } from "node:stream"

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"

import { offer, suppressionEntry, suppressionSyncRun } from "@workspace/db"

import { encryptWithAppKey } from "./app-encryption.js"
import { hashEmail } from "./email.js"
import { OPTIZMO_DEFAULT_BASE_URL } from "./optizmo-client.js"
import {
  OPTIZMO_FIRST_DOWNLOAD_ALERT_TYPE,
  OPTIZMO_SYNC_ALERT_TYPE,
  collectEmailsFromCsvChunk,
  collectSuppressionValuesFromCsvChunk,
  optizmoFirstDownloadAlertDedupeKey,
  optizmoSyncAlertDedupeKey,
  parseOptizmoEmailStream,
  parseOptizmoSuppressionStream,
  processOptizmoSyncJob,
  streamOptizmoSuppressionHashes,
} from "./optizmo-sync.js"

function prepareSuccess(format: "plain" | "md5" = "plain") {
  return HttpResponse.json({
    result: "success",
    format,
    campaign_name: "Test",
    download_link: `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/getfile/${MAILER_KEY}?token=api-secret&dcma=x`,
    optout_link: "https://example.com/o",
    delta_timestamp: 1,
    help: "Use the download_link",
  })
}

const OFFER_ID = "019a0000-0000-7000-8000-0000000000aa"
const KEY = Buffer.alloc(32, 9).toString("base64")
const MAILER_KEY = "m-offer-key"
const ENC = encryptWithAppKey(MAILER_KEY, KEY)

const openAlert = vi.hoisted(() => vi.fn())
const closeAlert = vi.hoisted(() => vi.fn())
const recordIntegrationResult = vi.hoisted(() => vi.fn())

vi.mock("./alerts.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, openAlert, closeAlert }
})

vi.mock("./integration-sync-state.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, recordIntegrationResult }
})

const server = setupServer()

beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" })
})

afterEach(() => {
  server.resetHandlers()
  openAlert.mockReset()
  closeAlert.mockReset()
  recordIntegrationResult.mockReset()
})

afterAll(() => {
  server.close()
})

function permanentFailure(message: string): Error {
  return Object.assign(new Error(message), { name: "UnrecoverableError" })
}

describe("optizmo-sync helpers", () => {
  it("collects and normalises emails from csv rows", () => {
    expect(
      collectEmailsFromCsvChunk(
        [["Email"], ["  A@Example.com "], ["bad"], ["b@example.com"]],
        0
      )
    ).toEqual(["a@example.com", "b@example.com"])
  })

  it("collects md5 hashes or email hashes for storage", () => {
    expect(
      collectSuppressionValuesFromCsvChunk(
        [["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"], ["not-a-hash"]],
        null,
        "md5"
      )
    ).toEqual(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"])
    expect(
      collectSuppressionValuesFromCsvChunk([["a@example.com"]], null, "plain")
    ).toEqual([hashEmail("a@example.com")])
    expect(
      collectSuppressionValuesFromCsvChunk(
        [
          ["skip", "  B@Example.com "],
          ["skip", ""],
          ["skip", 12 as unknown as string],
          ["skip", "bad"],
        ],
        1,
        "plain"
      )
    ).toEqual([hashEmail("b@example.com")])
    expect(
      collectEmailsFromCsvChunk(
        [
          ["x", "c@example.com"],
          ["x", 5 as unknown as string],
        ],
        1
      )
    ).toEqual(["c@example.com"])
  })

  it("parses a streamed csv without loading the whole file", async () => {
    const stream = Readable.from([
      "email\n",
      "one@example.com\n",
      "two@example.com\n",
    ])
    const hashes = await parseOptizmoEmailStream(stream)
    expect([...hashes].sort()).toEqual(
      [hashEmail("one@example.com"), hashEmail("two@example.com")].sort()
    )
  })

  it("parses md5 suppression lines", async () => {
    const stream = Readable.from([
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n",
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n",
    ])
    const hashes = await parseOptizmoSuppressionStream(stream, "md5")
    expect([...hashes].sort()).toEqual([
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    ])
  })

  it("streams md5 hashes in fixed-size chunks", async () => {
    const stream = Readable.from([
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n",
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n",
      "cccccccccccccccccccccccccccccccc\n",
    ])
    const chunks: string[][] = []
    const seen = await streamOptizmoSuppressionHashes(
      stream,
      "md5",
      async (chunk) => {
        chunks.push([...chunk])
      },
      2
    )
    expect(seen).toBe(3)
    expect(chunks).toEqual([
      ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
      ["cccccccccccccccccccccccccccccccc"],
    ])
  })
})

describe("processOptizmoSyncJob", () => {
  beforeEach(() => {
    openAlert.mockResolvedValue({ created: true, alert: {} })
    closeAlert.mockResolvedValue({ closed: true, alert: {} })
    recordIntegrationResult.mockResolvedValue({})
  })

  it("syncs via msw fixture and upserts suppressions", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () => prepareSuccess("plain")
      ),
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/getfile/${MAILER_KEY}`,
        () =>
          HttpResponse.text("email\nalice@example.com\nbob@example.com\n", {
            headers: { "content-type": "text/plain" },
          })
      )
    )

    const inserted: unknown[] = []
    const updates: unknown[] = []
    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }

    const db = {
      select: vi.fn(() => ({
        from: (table: unknown) => {
          if (table === offer) {
            return {
              where: () => ({
                limit: async () => [offerRow],
              }),
            }
          }
          return {
            where: async () => [],
          }
        },
      })),
      insert: vi.fn((table: unknown) => ({
        values: (values: unknown) => ({
          returning: async () => {
            if (table === suppressionSyncRun) {
              return [{ id: "run-1" }]
            }
            inserted.push(values)
            if (Array.isArray(values)) {
              return values.map((_, index) => ({ id: `ins-${String(index)}` }))
            }
            return [{ id: "ins-0" }]
          },
          onConflictDoNothing: () => ({
            returning: async () => {
              inserted.push(values)
              if (Array.isArray(values)) {
                return values.map((_, index) => ({
                  id: `ins-${String(index)}`,
                }))
              }
              return [{ id: "ins-0" }]
            },
          }),
        }),
      })),
      update: vi.fn((table: unknown) => ({
        set: (values: unknown) => ({
          where: () => ({
            returning: async () => {
              updates.push({ table, values })
              if (table === suppressionEntry) {
                return []
              }
              return [{ id: "updated" }]
            },
          }),
        }),
      })),
    }

    const result = await processOptizmoSyncJob(
      { offer_id: OFFER_ID, trigger: "manual" },
      {
        db: db as never,
        env: { OPTIZMO_API_KEY: "api-secret", APP_ENCRYPTION_KEY: KEY },
        encryptionKey: KEY,
        permanentFailure,
      }
    )

    expect(result).toMatchObject({
      kind: "offer",
      offerId: OFFER_ID,
      emailsSeen: 2,
      rowsAdded: 2,
    })
    expect(closeAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: OPTIZMO_SYNC_ALERT_TYPE,
        dedupeKey: optizmoSyncAlertDedupeKey(OFFER_ID),
      })
    )
    expect(recordIntegrationResult).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ name: "optizmo", ok: true })
    )
  })

  it("fails empty files without deleting existing suppressions", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () => prepareSuccess("plain")
      ),
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/getfile/${MAILER_KEY}`,
        () =>
          HttpResponse.text("email\n", {
            headers: { "content-type": "text/plain" },
          })
      )
    )

    let suppressionUpdates = 0
    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: (table: unknown) => {
          if (table === offer) {
            return {
              where: () => ({
                limit: async () => [offerRow],
              }),
            }
          }
          return { where: async () => [] }
        },
      })),
      insert: vi.fn((table: unknown) => ({
        values: () => ({
          returning: async () => {
            if (table === suppressionSyncRun) {
              return [{ id: "run-empty" }]
            }
            return []
          },
          onConflictDoNothing: () => ({
            returning: async () => [],
          }),
        }),
      })),
      update: vi.fn((table: unknown) => ({
        set: () => ({
          where: () => ({
            returning: async () => {
              if (table === suppressionEntry) {
                suppressionUpdates += 1
              }
              return [{ id: "x" }]
            },
          }),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID, trigger: "scheduled" },
        {
          db: db as never,
          env: { OPTIZMO_API_KEY: "api-secret" },
          encryptionKey: KEY,
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })

    expect(suppressionUpdates).toBe(0)
    expect(openAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: OPTIZMO_SYNC_ALERT_TYPE,
        dedupeKey: optizmoSyncAlertDedupeKey(OFFER_ID),
      })
    )
    expect(recordIntegrationResult).not.toHaveBeenCalled()
  })

  it("alerts when Optizmo refuses the first download", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () =>
          HttpResponse.text("First download must be completed manually", {
            status: 403,
          })
      )
    )

    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [offerRow],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: () => ({
          returning: async () => [{ id: "run-first" }],
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => [{ id: "x" }],
          }),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: db as never,
          env: { OPTIZMO_API_KEY: "api-secret" },
          encryptionKey: KEY,
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })

    expect(openAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: OPTIZMO_FIRST_DOWNLOAD_ALERT_TYPE,
        dedupeKey: optizmoFirstDownloadAlertDedupeKey(OFFER_ID),
      })
    )
  })

  it("fans out one job per active offer when payload has no offer_id", async () => {
    const add = vi.fn(async () => undefined)
    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: async () => [
            { id: OFFER_ID },
            { id: "019a0000-0000-7000-8000-0000000000bb" },
          ],
        }),
      })),
    }

    const result = await processOptizmoSyncJob(
      {},
      {
        db: db as never,
        env: {},
        syncQueue: { add, getJob: vi.fn() },
        now: new Date("2026-11-17T08:00:00.000Z"),
        permanentFailure,
      }
    )

    expect(result).toEqual({ kind: "fanout", enqueued: 2 })
    expect(add).toHaveBeenCalledTimes(2)
  })

  it("requires a sync queue for fan-out", async () => {
    await expect(
      processOptizmoSyncJob(
        {},
        {
          db: { select: vi.fn() } as never,
          env: {},
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })
  })

  it("rejects missing inactive and keyless offers", async () => {
    const dbMissing = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      })),
    }
    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: dbMissing as never,
          env: {},
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })

    const dbInactive = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: OFFER_ID,
                status: "paused",
                hasOptizmoMailerAccessKey: true,
                optizmoMailerAccessKeyEncrypted: ENC,
              },
            ],
          }),
        }),
      })),
    }
    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: dbInactive as never,
          env: {},
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })

    const dbNoKey = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: OFFER_ID,
                status: "active",
                hasOptizmoMailerAccessKey: false,
                optizmoMailerAccessKeyEncrypted: null,
              },
            ],
          }),
        }),
      })),
    }
    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: dbNoKey as never,
          env: {},
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })
  })

  it("fails permanently when OPTIZMO_API_KEY is missing", async () => {
    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [offerRow],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: () => ({
          returning: async () => [{ id: "run-cfg" }],
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => [{ id: "x" }],
          }),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: db as never,
          env: {},
          encryptionKey: KEY,
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })
  })

  it("fails permanently when mailer key cannot be decrypted", async () => {
    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: "not.a.valid.payload",
    }
    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [offerRow],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: () => ({
          returning: async () => [{ id: "run-dec" }],
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => [{ id: "x" }],
          }),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: db as never,
          env: { OPTIZMO_API_KEY: "api-secret" },
          encryptionKey: KEY,
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({ name: "UnrecoverableError" })
  })

  it("rethrows retryable Optizmo HTTP errors for worker backoff", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () => HttpResponse.json({ result: "error" }, { status: 503 })
      )
    )

    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [offerRow],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: () => ({
          returning: async () => [{ id: "run-retry" }],
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => [{ id: "x" }],
          }),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: db as never,
          env: { OPTIZMO_API_KEY: "api-secret" },
          encryptionKey: KEY,
          permanentFailure,
        }
      )
    ).rejects.toMatchObject({
      name: "OptizmoClientError",
      code: "http",
      retryable: true,
    })
  })

  it("syncs md5 lists and uses APP_ENCRYPTION_KEY from env", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () => prepareSuccess("md5")
      ),
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/getfile/${MAILER_KEY}`,
        () =>
          HttpResponse.text(
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\nbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n",
            { headers: { "content-type": "text/plain" } }
          )
      )
    )

    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: (table: unknown) => {
          if (table === offer) {
            return {
              where: () => ({
                limit: async () => [offerRow],
              }),
            }
          }
          return { where: async () => [] }
        },
      })),
      insert: vi.fn((table: unknown) => ({
        values: (values: unknown) => ({
          returning: async () => {
            if (table === suppressionSyncRun) {
              return [{ id: "run-md5" }]
            }
            return Array.isArray(values)
              ? values.map((_, i) => ({ id: `m-${String(i)}` }))
              : [{ id: "m-0" }]
          },
          onConflictDoNothing: () => ({
            returning: async () => {
              return Array.isArray(values)
                ? values.map((_, i) => ({ id: `m-${String(i)}` }))
                : [{ id: "m-0" }]
            },
          }),
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => [],
          }),
        }),
      })),
    }

    const result = await processOptizmoSyncJob(
      { offer_id: OFFER_ID, trigger: "manual" },
      {
        db: db as never,
        env: {
          OPTIZMO_API_KEY: "api-secret",
          APP_ENCRYPTION_KEY: KEY,
          OPTIZMO_API_BASE_URL: OPTIZMO_DEFAULT_BASE_URL,
        },
        permanentFailure,
      }
    )
    expect(result).toMatchObject({
      kind: "offer",
      emailsSeen: 2,
      rowsAdded: 2,
    })
  })

  it("marks sync failed and rethrows unexpected non-Optizmo errors", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () => prepareSuccess("plain")
      ),
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/getfile/${MAILER_KEY}`,
        () =>
          HttpResponse.text("email\na@example.com\n", {
            headers: { "content-type": "text/plain" },
          })
      )
    )

    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: (table: unknown) => {
          if (table === offer) {
            return {
              where: () => ({
                limit: async () => [offerRow],
              }),
            }
          }
          return { where: async () => [] }
        },
      })),
      insert: vi.fn((table: unknown) => ({
        values: (values: unknown) => ({
          returning: async () => {
            if (table === suppressionSyncRun) {
              return [{ id: "run-boom" }]
            }
            return Array.isArray(values)
              ? values.map((_, i) => ({ id: `b-${String(i)}` }))
              : [{ id: "b-0" }]
          },
          onConflictDoNothing: () => ({
            returning: async () => {
              throw new Error("insert exploded")
            },
          }),
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => Promise.resolve([{ id: "x" }]),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: db as never,
          env: { OPTIZMO_API_KEY: "api-secret" },
          encryptionKey: KEY,
          permanentFailure,
        }
      )
    ).rejects.toThrow("insert exploded")
    expect(openAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: OPTIZMO_SYNC_ALERT_TYPE,
        dedupeKey: optizmoSyncAlertDedupeKey(OFFER_ID),
      })
    )
  })

  it("throws OptizmoPermanentFailure when no permanentFailure helper is provided", async () => {
    const dbMissing = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      })),
    }
    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: dbMissing as never,
          env: {},
        }
      )
    ).rejects.toMatchObject({ name: "OptizmoPermanentFailure" })
  })

  it("treats empty-file permanent failures as terminal inside the sync try", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () => prepareSuccess("plain")
      ),
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/getfile/${MAILER_KEY}`,
        () =>
          HttpResponse.text("email\n", {
            headers: { "content-type": "text/plain" },
          })
      )
    )
    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [offerRow],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: () => ({
          returning: async () => [{ id: "run-empty-2" }],
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => Promise.resolve([{ id: "x" }]),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: db as never,
          env: { OPTIZMO_API_KEY: "api-secret" },
          encryptionKey: KEY,
        }
      )
    ).rejects.toMatchObject({ name: "OptizmoPermanentFailure" })
  })

  it("ignores permanentFailure helpers that throw while probing", async () => {
    server.use(
      http.get(
        `${OPTIZMO_DEFAULT_BASE_URL}/accesskey/download/${MAILER_KEY}`,
        () => HttpResponse.json({ result: "error" }, { status: 503 })
      )
    )
    const offerRow = {
      id: OFFER_ID,
      status: "active",
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: ENC,
    }
    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [offerRow],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: () => ({
          returning: async () => [{ id: "run-probe" }],
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => Promise.resolve([{ id: "x" }]),
        }),
      })),
    }

    await expect(
      processOptizmoSyncJob(
        { offer_id: OFFER_ID },
        {
          db: db as never,
          env: { OPTIZMO_API_KEY: "api-secret" },
          encryptionKey: KEY,
          permanentFailure: () => {
            throw new Error("probe failed")
          },
        }
      )
    ).rejects.toMatchObject({
      name: "OptizmoClientError",
      retryable: true,
    })
  })
})
