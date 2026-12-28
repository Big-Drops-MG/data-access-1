import { createHmac } from "node:crypto"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { describe, expect, it, vi } from "vitest"

import { feedbackItem, fblMessages, providerReport } from "@workspace/db"
import { buildArfMessage } from "@/lib/fbl/fixtures"
import { FBL_INBOUND_MAX_SKEW_MS, handleFblInbound } from "@/lib/fbl/inbound"

type CloudflareFblWorker = {
  email: (
    message: {
      raw: ReadableStream<Uint8Array>
      rawSize: number
      setReject: (reason: string) => void
    },
    env: { HUB_BASE_URL: string; FBL_INBOUND_SECRET: string }
  ) => Promise<void>
}

async function loadCloudflareFblWorker(): Promise<CloudflareFblWorker> {
  const workerFile = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "..",
    "..",
    "infra",
    "cloudflare-fbl-worker",
    "src",
    "index.ts"
  )
  const loaded = (await import(pathToFileURL(workerFile).href)) as {
    default: CloudflareFblWorker
  }
  return loaded.default
}

const SECRET =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

function sign(secret: string, ts: string, body: Buffer): string {
  return createHmac("sha256", secret)
    .update(`${ts}.`)
    .update(body)
    .digest("hex")
}

describe("handleFblInbound", () => {
  it("keeps the Yahoo report and review item when only the attached original identifies the send", async () => {
    const ehId = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d44"
    const raw = buildArfMessage({
      from: "feedback@arf.mail.yahoo.com",
      originalMessageId: "original@example.com",
      recipientEmail: "test@example.com",
    })
      .replace(/^Original-Mail-Message-ID: .+\r\n/m, "")
      .replace("Subject: Hello", `X-EH-ID: ${ehId}\r\nSubject: Hello`)
    const body = Buffer.from(raw)
    const timestamp = String(Date.now())
    const writes = new Map<unknown, unknown>()
    const tx = {
      insert: (table: unknown) => ({
        values: (values: unknown) => {
          writes.set(table, values)
          const returning = async () => [
            { id: table === fblMessages ? "inbox-id" : "review-id" },
          ]
          return { returning, onConflictDoNothing: () => ({ returning }) }
        },
      }),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ messageId: ehId, recipientId: "recipient" }],
          }),
        }),
      }),
    }
    const enqueueParse = vi.fn()
    const result = await handleFblInbound(
      { timestamp, signature: sign(SECRET, timestamp, body), body },
      {
        secret: SECRET,
        db: {
          transaction: (run: (db: typeof tx) => Promise<string>) => run(tx),
        } as never,
        enqueueParse,
      }
    )
    expect(result.status).toBe(202)
    expect(writes.get(fblMessages)).toEqual({ raw })
    expect(writes.get(feedbackItem)).toMatchObject({
      messageId: ehId,
      provider: "yahoo",
      status: "pending",
    })
    expect(writes.get(providerReport)).toMatchObject({
      feedbackItemId: "review-id",
      parsed: {
        kind: "arf",
        ses_message_ids: ["original@example.com", "original"],
      },
    })
    expect(enqueueParse).toHaveBeenCalledWith("inbox-id")
  })

  it("accepts the Cloudflare Worker's signed raw MIME without transcoding", async () => {
    const insertRaw = vi.fn().mockResolvedValue("msg-1")
    const enqueueParse = vi.fn()
    const bytes = new Uint8Array([65, 58, 32, 233, 13, 10, 13, 10, 255])
    const post = vi.fn(async (url: string, init: RequestInit) => {
      const request = new Request(url, init)
      expect(request.url).toBe("https://hub.example/api/ext/fbl/inbound")
      expect(request.method).toBe("POST")
      expect(request.headers.get("content-type")).toBe("message/rfc822")
      return handleFblInbound(
        {
          timestamp: request.headers.get("x-timestamp"),
          signature: request.headers.get("x-signature"),
          body: Buffer.from(await request.arrayBuffer()),
        },
        { secret: SECRET, insertRaw, enqueueParse }
      )
    })
    vi.stubGlobal("fetch", post)
    const worker = await loadCloudflareFblWorker()
    const deliver = (secret: string) =>
      worker.email(
        {
          raw: new Blob([bytes]).stream(),
          rawSize: bytes.length,
          setReject: vi.fn(),
        },
        { HUB_BASE_URL: "https://hub.example/", FBL_INBOUND_SECRET: secret }
      )
    try {
      await deliver(SECRET)
      expect(insertRaw).toHaveBeenCalledWith(
        Buffer.from(bytes).toString("latin1")
      )
      expect(enqueueParse).toHaveBeenCalledWith("msg-1")
      await expect(deliver("different")).rejects.toThrow("401")
      await expect(deliver("")).rejects.toThrow("FBL_INBOUND_SECRET")
      expect(enqueueParse).toHaveBeenCalledTimes(1)
      expect(post).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("stores raw bytes as latin1, enqueues parse job, and returns 202 accepted", async () => {
    const nowMs = 1_700_000_000_000
    const ts = String(nowMs)
    const body = Buffer.from([
      0x46, 0x72, 0x6f, 0x6d, 0x3a, 0x20, 0xe9, 0x0d, 0x0a, 0x0d, 0x0a, 0xff,
    ])
    const insertRaw = vi.fn().mockResolvedValue("msg-uuid-1")
    const enqueueParse = vi.fn().mockResolvedValue(undefined)

    const res = await handleFblInbound(
      {
        timestamp: ts,
        signature: sign(SECRET, ts, body),
        body,
      },
      {
        secret: SECRET,
        now: () => nowMs,
        insertRaw,
        enqueueParse,
      }
    )

    expect(res.status).toBe(202)
    expect(await res.text()).toBe("accepted")
    expect(insertRaw).toHaveBeenCalledTimes(1)
    expect(
      Buffer.from(insertRaw.mock.calls[0]![0] as string, "latin1")
    ).toEqual(body)
    expect(enqueueParse).toHaveBeenCalledWith("msg-uuid-1")
  })

  it("rejects stale or missing timestamps with 401 stale", async () => {
    const nowMs = 1_700_000_000_000
    const body = Buffer.from("Subject: Test\r\n\r\nHello")
    const insertRaw = vi.fn()
    const enqueueParse = vi.fn()

    const cases = [
      null,
      "",
      "not-a-number",
      String(nowMs - FBL_INBOUND_MAX_SKEW_MS - 1),
      String(nowMs + FBL_INBOUND_MAX_SKEW_MS + 1),
    ]

    for (const timestamp of cases) {
      const res = await handleFblInbound(
        {
          timestamp,
          signature: sign(SECRET, timestamp ?? "", body),
          body,
        },
        { secret: SECRET, now: () => nowMs, insertRaw, enqueueParse }
      )
      expect(res.status).toBe(401)
      expect(await res.text()).toBe("stale")
    }

    expect(insertRaw).not.toHaveBeenCalled()
    expect(enqueueParse).not.toHaveBeenCalled()
  })

  it("rejects invalid or non-hex signatures with 401 bad signature", async () => {
    const nowMs = 1_700_000_000_000
    const ts = String(nowMs)
    const body = Buffer.from("Subject: Test\r\n\r\nHello")
    const insertRaw = vi.fn()
    const enqueueParse = vi.fn()

    const wrongSig = sign("wrong-secret", ts, body)
    for (const signature of [null, "", "abc", "z".repeat(64), wrongSig]) {
      const res = await handleFblInbound(
        { timestamp: ts, signature, body },
        { secret: SECRET, now: () => nowMs, insertRaw, enqueueParse }
      )
      expect(res.status).toBe(401)
      expect(await res.text()).toBe("bad signature")
    }

    expect(insertRaw).not.toHaveBeenCalled()
    expect(enqueueParse).not.toHaveBeenCalled()
  })

  it("returns 503 when FBL_INBOUND_SECRET is not configured", async () => {
    const nowMs = 1_700_000_000_000
    const ts = String(nowMs)
    const body = Buffer.from("Subject: Test\r\n\r\nHello")

    const res = await handleFblInbound(
      { timestamp: ts, signature: sign(SECRET, ts, body), body },
      { secret: "", now: () => nowMs }
    )

    expect(res.status).toBe(503)
  })
})
