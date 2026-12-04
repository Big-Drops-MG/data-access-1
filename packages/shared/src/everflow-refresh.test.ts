import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Database } from "@workspace/db/client"
import { AppError } from "./errors.js"

const openAlert = vi.hoisted(() => vi.fn())
const closeAlert = vi.hoisted(() => vi.fn())
const writeAudit = vi.hoisted(() => vi.fn())
const recordIntegrationResult = vi.hoisted(() => vi.fn())
const encryptWithAppKey = vi.hoisted(() => vi.fn())
const readAppEncryptionKeyFromEnv = vi.hoisted(() => vi.fn())
const enqueueOptizmoSyncJob = vi.hoisted(() => vi.fn())

vi.mock("./alerts.js", () => ({
  openAlert,
  closeAlert,
}))

vi.mock("./audit.js", () => ({
  writeAudit,
}))

vi.mock("./integration-sync-state.js", () => ({
  recordIntegrationResult,
}))

vi.mock("./optizmo-queue.js", () => ({
  enqueueOptizmoSyncJob,
}))

vi.mock("./app-encryption.js", () => ({
  AppEncryptionError: class AppEncryptionError extends Error {
    constructor(message: string) {
      super(message)
      this.name = "AppEncryptionError"
    }
  },
  encryptWithAppKey,
  readAppEncryptionKeyFromEnv,
}))

import { AppEncryptionError } from "./app-encryption.js"
import {
  EVERFLOW_OFFER_REFRESH_FAILED_ALERT_TYPE,
  OFFER_UNSUBSCRIBE_URL_CHANGED_ALERT_TYPE,
  everflowRefreshFailedDedupeKey,
  normalizeStoredUnsubscribeUrl,
  offerUnsubscribeUrlChangedDedupeKey,
  processEverflowRefreshJob,
  refreshOfferFromEverflow,
} from "./everflow-refresh.js"

const OFFER_ID = "019a0000-0000-7000-8000-0000000000aa"
const at = new Date("2026-12-04T12:00:00.000Z")

const storedOffer = {
  id: OFFER_ID,
  name: "Q4 relaunch",
  externalRef: "2049",
  everflowOfferId: 2049,
  status: "active" as const,
  approvedSubjectLines: ["Subject A"],
  approvedFromLines: ["From A"],
  trackingLinks: {
    tracking_url: "https://track.example/x",
    impression_tracking_url: null,
    redirect_tracking_url: null,
    urls: [],
  },
  creatives: [],
  unsubscribeUrl: "https://unsub.example/old",
  suppressionFileUrl: null,
  optizmoMailerAccessKeyEncrypted: "enc.key",
  hasOptizmoMailerAccessKey: true,
  lastSyncedAt: at,
  createdAt: at,
  updatedAt: at,
}

function detail(overrides: Record<string, unknown> = {}) {
  return {
    network_offer_id: 2049,
    name: "Q4 relaunch v2",
    offer_status: "active",
    tracking_url: "https://track.example/x",
    impression_tracking_url: null,
    redirect_tracking_url: null,
    subject_lines: ["Subject A"],
    from_lines: ["From A"],
    creatives: [
      {
        network_offer_creative_id: 1,
        name: "CR1",
        creative_type: "html",
        creative_status: "active",
        resource_url: "https://cdn.example/c",
      },
    ],
    urls: [
      {
        network_offer_url_id: 10,
        name: "Default",
        preview_url: "https://preview.example",
      },
    ],
    unsubscribe_url: "https://unsub.example/new",
    suppression_file_url: "https://suppress.example/f",
    optizmo_mailer_access_key: null as string | null,
    ...overrides,
  }
}

function query(result: unknown) {
  const q: Record<string, unknown> = {}
  const self = () => q
  for (const method of [
    "select",
    "from",
    "where",
    "orderBy",
    "limit",
    "insert",
    "values",
    "returning",
    "update",
    "set",
  ]) {
    q[method] = vi.fn(self)
  }
  q.then = (
    onFulfilled: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown
  ) => Promise.resolve(result).then(onFulfilled, onRejected)
  return q
}

function dbWithOffer(row: unknown, updated = row) {
  return {
    select: vi.fn(() => query([row])),
    transaction: vi.fn(async (fn: (tx: Database) => Promise<unknown>) => {
      const tx = {
        update: vi.fn(() => query([updated])),
      }
      return fn(tx as never as Database)
    }),
  }
}

describe("normalizeStoredUnsubscribeUrl", () => {
  it("trims and nulls empty values", () => {
    expect(normalizeStoredUnsubscribeUrl(" https://a.example/u ")).toBe(
      "https://a.example/u"
    )
    expect(normalizeStoredUnsubscribeUrl("   ")).toBeNull()
    expect(normalizeStoredUnsubscribeUrl(null)).toBeNull()
    expect(normalizeStoredUnsubscribeUrl(undefined)).toBeNull()
  })
})

describe("refreshOfferFromEverflow", () => {
  beforeEach(() => {
    openAlert.mockReset()
    closeAlert.mockReset()
    writeAudit.mockReset()
    recordIntegrationResult.mockReset()
    encryptWithAppKey.mockReset()
    readAppEncryptionKeyFromEnv.mockReset()
    enqueueOptizmoSyncJob.mockReset()
    writeAudit.mockResolvedValue(undefined)
    openAlert.mockResolvedValue({ created: true })
    closeAlert.mockResolvedValue({ closed: true })
    recordIntegrationResult.mockResolvedValue(undefined)
    encryptWithAppKey.mockReturnValue("enc.new")
    readAppEncryptionKeyFromEnv.mockReturnValue(
      "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
    )
    enqueueOptizmoSyncJob.mockResolvedValue(undefined)
  })

  it("updates the offer, alerts on unsubscribe URL change, and closes refresh-failed", async () => {
    const updated = {
      ...storedOffer,
      unsubscribeUrl: "https://unsub.example/new",
      name: "Q4 relaunch v2",
      status: "inactive" as const,
      updatedAt: at,
      lastSyncedAt: at,
    }
    const db = dbWithOffer(storedOffer, updated)

    const result = await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      actor: { type: "user", id: OFFER_ID },
      fetchOffer: async () => detail({ offer_status: "paused" }),
    })

    expect(result.unsubscribeUrlChanged).toBe(true)
    expect(result.row.unsubscribeUrl).toBe("https://unsub.example/new")
    expect(openAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: OFFER_UNSUBSCRIBE_URL_CHANGED_ALERT_TYPE,
        dedupeKey: offerUnsubscribeUrlChangedDedupeKey(OFFER_ID),
        severity: "warning",
      })
    )
    expect(closeAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: EVERFLOW_OFFER_REFRESH_FAILED_ALERT_TYPE,
        dedupeKey: everflowRefreshFailedDedupeKey(OFFER_ID),
      })
    )
    expect(writeAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "offer.refreshed" })
    )
  })

  it("opens refresh-failed when Everflow fetch fails", async () => {
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(),
    }

    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: { EVERFLOW_API_KEY: "key" },
        now: at,
        fetchOffer: async () => {
          throw AppError.unavailable([
            { path: "everflow", message: "Everflow request timed out" },
          ])
        },
      })
    ).rejects.toMatchObject({ code: "unavailable" })

    expect(openAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: EVERFLOW_OFFER_REFRESH_FAILED_ALERT_TYPE,
        dedupeKey: everflowRefreshFailedDedupeKey(OFFER_ID),
      })
    )
    expect(db.transaction).not.toHaveBeenCalled()
  })

  it("opens refresh-failed for non-AppError fetch failures", async () => {
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(),
    }

    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: { EVERFLOW_API_KEY: "key" },
        now: at,
        fetchOffer: async () => {
          throw new Error("network down")
        },
      })
    ).rejects.toThrow("network down")

    expect(openAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        payload: expect.objectContaining({ message: "network down" }),
      })
    )
  })

  it("does not alert when unsubscribe URL is unchanged", async () => {
    const updated = { ...storedOffer, name: "Same URL" }
    const db = dbWithOffer(storedOffer, updated)

    const result = await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      actor: { type: "system" },
      fetchOffer: async () =>
        detail({
          name: "Same URL",
          unsubscribe_url: " https://unsub.example/old ",
        }),
    })

    expect(result.unsubscribeUrlChanged).toBe(false)
    expect(openAlert).not.toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: OFFER_UNSUBSCRIBE_URL_CHANGED_ALERT_TYPE,
      })
    )
  })

  it("reuses one dedupe key when the unsubscribe URL changes again", async () => {
    const first = {
      ...storedOffer,
      unsubscribeUrl: "https://unsub.example/new",
    }
    const second = {
      ...storedOffer,
      unsubscribeUrl: "https://unsub.example/newer",
    }
    const dbFirst = dbWithOffer(storedOffer, first)
    const dbSecond = dbWithOffer(first, second)

    await refreshOfferFromEverflow(OFFER_ID, {
      db: dbFirst as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      fetchOffer: async () =>
        detail({ unsubscribe_url: "https://unsub.example/new" }),
    })
    await refreshOfferFromEverflow(OFFER_ID, {
      db: dbSecond as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      fetchOffer: async () =>
        detail({ unsubscribe_url: "https://unsub.example/newer" }),
    })

    const urlChangeAlerts = openAlert.mock.calls.filter(
      (call) => call[1]?.type === OFFER_UNSUBSCRIBE_URL_CHANGED_ALERT_TYPE
    )
    expect(urlChangeAlerts).toHaveLength(2)
    expect(urlChangeAlerts[0]?.[1]).toMatchObject({
      dedupeKey: offerUnsubscribeUrlChangedDedupeKey(OFFER_ID),
      severity: "warning",
      refreshPayload: true,
      payload: expect.objectContaining({
        offer_id: OFFER_ID,
        everflow_offer_id: 2049,
        previous_unsubscribe_url: "https://unsub.example/old",
        unsubscribe_url: "https://unsub.example/new",
      }),
    })
    expect(urlChangeAlerts[1]?.[1]).toMatchObject({
      dedupeKey: offerUnsubscribeUrlChangedDedupeKey(OFFER_ID),
      refreshPayload: true,
      payload: expect.objectContaining({
        previous_unsubscribe_url: "https://unsub.example/new",
        unsubscribe_url: "https://unsub.example/newer",
      }),
    })
  })

  it("rejects missing offers", async () => {
    const db = {
      select: vi.fn(() => query([])),
      transaction: vi.fn(),
    }
    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: {},
        fetchOffer: async () => detail(),
      })
    ).rejects.toMatchObject({ code: "not_found" })
  })

  it("rejects offers without an Everflow id", async () => {
    const db = {
      select: vi.fn(() => query([{ ...storedOffer, everflowOfferId: null }])),
      transaction: vi.fn(),
    }
    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: {},
        fetchOffer: async () => detail(),
      })
    ).rejects.toMatchObject({ code: "validation_failed" })
  })

  it("re-encrypts mailer key and enqueues Optizmo sync", async () => {
    const updated = {
      ...storedOffer,
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: "enc.new",
    }
    const db = dbWithOffer(storedOffer, updated)
    const enqueueOptizmoSync = vi.fn(async () => undefined)

    await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: {
        EVERFLOW_API_KEY: "key",
        APP_ENCRYPTION_KEY: "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      },
      now: at,
      actor: { type: "user", id: OFFER_ID, requestId: OFFER_ID },
      enqueueOptizmoSync,
      fetchOffer: async () =>
        detail({
          unsubscribe_url: "https://unsub.example/old",
          optizmo_mailer_access_key: "fresh-key",
        }),
    })

    expect(encryptWithAppKey).toHaveBeenCalledWith(
      "fresh-key",
      "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
    )
    expect(enqueueOptizmoSync).toHaveBeenCalledWith(OFFER_ID)
  })

  it("uses syncQueue to enqueue Optizmo when no enqueue helper is provided", async () => {
    const updated = {
      ...storedOffer,
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: "enc.new",
    }
    const db = dbWithOffer(storedOffer, updated)
    const syncQueue = { add: vi.fn(), getJob: vi.fn() }

    await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: {},
      encryptionKey: "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      now: at,
      syncQueue,
      fetchOffer: async () =>
        detail({
          unsubscribe_url: "https://unsub.example/old",
          optizmo_mailer_access_key: "fresh-key",
        }),
    })

    expect(enqueueOptizmoSyncJob).toHaveBeenCalledWith(
      syncQueue,
      expect.objectContaining({
        offerId: OFFER_ID,
        trigger: "manual",
      })
    )
  })

  it("swallows Optizmo enqueue failures after refresh", async () => {
    const updated = {
      ...storedOffer,
      hasOptizmoMailerAccessKey: true,
      optizmoMailerAccessKeyEncrypted: "enc.new",
    }
    const db = dbWithOffer(storedOffer, updated)

    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: {},
        encryptionKey: "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        now: at,
        enqueueOptizmoSync: async () => {
          throw new Error("redis down")
        },
        fetchOffer: async () =>
          detail({
            unsubscribe_url: "https://unsub.example/old",
            optizmo_mailer_access_key: "fresh-key",
          }),
      })
    ).resolves.toMatchObject({ kind: "offer", offerId: OFFER_ID })
  })

  it("fails when encryption key cannot be read", async () => {
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(),
    }
    readAppEncryptionKeyFromEnv.mockImplementation(() => {
      throw new AppEncryptionError("APP_ENCRYPTION_KEY is not configured")
    })

    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: {},
        now: at,
        fetchOffer: async () =>
          detail({ optizmo_mailer_access_key: "fresh-key" }),
      })
    ).rejects.toMatchObject({ code: "unavailable" })

    expect(openAlert).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: EVERFLOW_OFFER_REFRESH_FAILED_ALERT_TYPE,
      })
    )
  })

  it("fails when encrypting the mailer key fails", async () => {
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(),
    }
    encryptWithAppKey.mockImplementation(() => {
      throw new AppEncryptionError("bad key")
    })

    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: {},
        encryptionKey: "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        now: at,
        fetchOffer: async () =>
          detail({ optizmo_mailer_access_key: "fresh-key" }),
      })
    ).rejects.toMatchObject({ code: "unavailable" })
  })

  it("marks non-active Everflow status as inactive and uses system audit actor", async () => {
    const updated = {
      ...storedOffer,
      name: "Paused offer",
      status: "inactive" as const,
      unsubscribeUrl: "https://unsub.example/old",
    }
    const db = dbWithOffer(storedOffer, updated)

    await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      fetchOffer: async () =>
        detail({
          name: "Paused offer",
          offer_status: "paused",
          unsubscribe_url: "https://unsub.example/old",
        }),
    })

    expect(writeAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actor: { type: "system" },
        after: expect.objectContaining({ status: "inactive" }),
      })
    )
  })

  it("throws when the update returning set is empty", async () => {
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(async (fn: (tx: Database) => Promise<unknown>) => {
        const tx = {
          update: vi.fn(() => query([])),
        }
        return fn(tx as never as Database)
      }),
    }

    await expect(
      refreshOfferFromEverflow(OFFER_ID, {
        db: db as never as Database,
        env: { EVERFLOW_API_KEY: "key" },
        now: at,
        fetchOffer: async () =>
          detail({ unsubscribe_url: "https://unsub.example/old" }),
      })
    ).rejects.toMatchObject({ code: "internal" })
  })

  it("skips Optizmo enqueue when mailer key is unchanged and no sync queue exists", async () => {
    const updated = {
      ...storedOffer,
      unsubscribeUrl: "https://unsub.example/old",
    }
    const db = dbWithOffer(storedOffer, updated)

    await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      fetchOffer: async () =>
        detail({
          unsubscribe_url: "https://unsub.example/old",
          optizmo_mailer_access_key: null,
        }),
    })

    expect(enqueueOptizmoSyncJob).not.toHaveBeenCalled()
  })
})

describe("processEverflowRefreshJob", () => {
  beforeEach(() => {
    openAlert.mockReset()
    closeAlert.mockReset()
    writeAudit.mockReset()
    recordIntegrationResult.mockReset()
    encryptWithAppKey.mockReset()
    enqueueOptizmoSyncJob.mockReset()
    writeAudit.mockResolvedValue(undefined)
    openAlert.mockResolvedValue({ created: true })
    closeAlert.mockResolvedValue({ closed: true })
    recordIntegrationResult.mockResolvedValue(undefined)
    encryptWithAppKey.mockReturnValue("enc.new")
  })

  it("fans out to active Everflow-linked offers", async () => {
    const add = vi.fn(async () => undefined)
    const db = {
      select: vi.fn(() =>
        query([
          { id: OFFER_ID },
          { id: "019a0000-0000-7000-8000-0000000000bb" },
        ])
      ),
    }

    const result = await processEverflowRefreshJob(
      {},
      {
        db: db as never as Database,
        env: {},
        syncQueue: { add, getJob: vi.fn() },
        now: at,
      }
    )

    expect(result).toEqual({ kind: "fanout", enqueued: 2 })
    expect(add).toHaveBeenCalledTimes(2)
  })

  it("requires a sync queue for fan-out", async () => {
    await expect(
      processEverflowRefreshJob(
        {},
        {
          db: { select: vi.fn() } as never as Database,
          env: {},
        }
      )
    ).rejects.toMatchObject({
      name: "EverflowPermanentFailure",
      message: "Sync queue is required for everflow-refresh fan-out",
    })
  })

  it("refreshes one offer with scheduled trigger", async () => {
    const updated = {
      ...storedOffer,
      unsubscribeUrl: "https://unsub.example/old",
    }
    const db = dbWithOffer(storedOffer, updated)

    const result = await processEverflowRefreshJob(
      {
        offer_id: OFFER_ID,
        trigger: "scheduled",
        request_id: OFFER_ID,
      },
      {
        db: db as never as Database,
        env: { EVERFLOW_API_KEY: "key" },
        now: at,
        fetchOffer: async () =>
          detail({ unsubscribe_url: "https://unsub.example/old" }),
      }
    )

    expect(result).toMatchObject({
      kind: "offer",
      offerId: OFFER_ID,
      unsubscribeUrlChanged: false,
    })
  })

  it("maps not_found to permanent failure", async () => {
    const permanentFailure = vi.fn((message: string) => {
      const error = new Error(message)
      error.name = "UnrecoverableError"
      return error
    })
    const db = {
      select: vi.fn(() => query([])),
      transaction: vi.fn(),
    }

    await expect(
      processEverflowRefreshJob(
        { offer_id: OFFER_ID },
        {
          db: db as never as Database,
          env: {},
          permanentFailure,
          fetchOffer: async () => detail(),
        }
      )
    ).rejects.toMatchObject({
      name: "UnrecoverableError",
      message: "Offer not found",
    })
  })

  it("maps validation_failed to permanent failure", async () => {
    const permanentFailure = vi.fn((message: string) => {
      const error = new Error(message)
      error.name = "UnrecoverableError"
      return error
    })
    const db = {
      select: vi.fn(() => query([{ ...storedOffer, everflowOfferId: null }])),
      transaction: vi.fn(),
    }

    await expect(
      processEverflowRefreshJob(
        { offer_id: OFFER_ID, trigger: "manual" },
        {
          db: db as never as Database,
          env: {},
          permanentFailure,
          fetchOffer: async () => detail(),
        }
      )
    ).rejects.toMatchObject({
      name: "UnrecoverableError",
      message: "Offer is not linked to an Everflow offer ID",
    })
  })

  it("rethrows retryable unavailable errors", async () => {
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(),
    }

    await expect(
      processEverflowRefreshJob(
        { offer_id: OFFER_ID },
        {
          db: db as never as Database,
          env: {},
          now: at,
          fetchOffer: async () => {
            throw AppError.unavailable([
              { path: "everflow", message: "Everflow request timed out" },
            ])
          },
        }
      )
    ).rejects.toMatchObject({ code: "unavailable" })
  })

  it("rethrows already-permanent failures", async () => {
    const permanent = new Error("already permanent")
    permanent.name = "UnrecoverableError"
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(),
    }

    await expect(
      processEverflowRefreshJob(
        { offer_id: OFFER_ID },
        {
          db: db as never as Database,
          env: {},
          now: at,
          permanentFailure: (message) => {
            const error = new Error(message)
            error.name = "UnrecoverableError"
            return error
          },
          fetchOffer: async () => {
            throw permanent
          },
        }
      )
    ).rejects.toBe(permanent)
  })
})
