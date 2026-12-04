import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Database } from "@workspace/db/client"
import { AppError } from "./errors.js"

const openAlert = vi.hoisted(() => vi.fn())
const closeAlert = vi.hoisted(() => vi.fn())
const writeAudit = vi.hoisted(() => vi.fn())
const recordIntegrationResult = vi.hoisted(() => vi.fn())
const encryptWithAppKey = vi.hoisted(() => vi.fn())
const readAppEncryptionKeyFromEnv = vi.hoisted(() => vi.fn())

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

describe("normalizeStoredUnsubscribeUrl", () => {
  it("trims and nulls empty values", () => {
    expect(normalizeStoredUnsubscribeUrl(" https://a.example/u ")).toBe(
      "https://a.example/u"
    )
    expect(normalizeStoredUnsubscribeUrl("   ")).toBeNull()
    expect(normalizeStoredUnsubscribeUrl(null)).toBeNull()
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
    writeAudit.mockResolvedValue(undefined)
    openAlert.mockResolvedValue({ created: true })
    closeAlert.mockResolvedValue({ closed: true })
    recordIntegrationResult.mockResolvedValue(undefined)
    encryptWithAppKey.mockReturnValue("enc.new")
    readAppEncryptionKeyFromEnv.mockReturnValue(
      "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
    )
  })

  it("updates the offer, alerts on unsubscribe URL change, and closes refresh-failed", async () => {
    const updated = {
      ...storedOffer,
      unsubscribeUrl: "https://unsub.example/new",
      name: "Q4 relaunch v2",
      updatedAt: at,
      lastSyncedAt: at,
    }
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(async (fn: (tx: Database) => Promise<unknown>) => {
        const tx = {
          update: vi.fn(() => query([updated])),
        }
        return fn(tx as never as Database)
      }),
    }

    const result = await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      actor: { type: "user", id: OFFER_ID },
      fetchOffer: async () => ({
        network_offer_id: 2049,
        name: "Q4 relaunch v2",
        offer_status: "active",
        tracking_url: "https://track.example/x",
        impression_tracking_url: null,
        redirect_tracking_url: null,
        subject_lines: ["Subject A"],
        from_lines: ["From A"],
        creatives: [],
        urls: [],
        unsubscribe_url: "https://unsub.example/new",
        suppression_file_url: null,
        optizmo_mailer_access_key: null,
      }),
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

  it("does not alert when unsubscribe URL is unchanged", async () => {
    const updated = { ...storedOffer, name: "Same URL" }
    const db = {
      select: vi.fn(() => query([storedOffer])),
      transaction: vi.fn(async (fn: (tx: Database) => Promise<unknown>) => {
        const tx = {
          update: vi.fn(() => query([updated])),
        }
        return fn(tx as never as Database)
      }),
    }

    const result = await refreshOfferFromEverflow(OFFER_ID, {
      db: db as never as Database,
      env: { EVERFLOW_API_KEY: "key" },
      now: at,
      fetchOffer: async () => ({
        network_offer_id: 2049,
        name: "Same URL",
        offer_status: "active",
        tracking_url: null,
        impression_tracking_url: null,
        redirect_tracking_url: null,
        subject_lines: [],
        from_lines: [],
        creatives: [],
        urls: [],
        unsubscribe_url: " https://unsub.example/old ",
        suppression_file_url: null,
        optizmo_mailer_access_key: null,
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
})

describe("processEverflowRefreshJob", () => {
  beforeEach(() => {
    openAlert.mockReset()
    closeAlert.mockReset()
    writeAudit.mockReset()
    recordIntegrationResult.mockReset()
    writeAudit.mockResolvedValue(undefined)
    openAlert.mockResolvedValue({ created: true })
    closeAlert.mockResolvedValue({ closed: true })
    recordIntegrationResult.mockResolvedValue(undefined)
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
})
