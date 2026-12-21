import { createHmac } from "node:crypto"

import { describe, expect, it, vi } from "vitest"

import { FBL_INBOUND_MAX_SKEW_MS, handleFblInbound } from "@/lib/fbl/inbound"

const SECRET =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

function sign(secret: string, ts: string, body: Buffer): string {
  return createHmac("sha256", secret)
    .update(`${ts}.`)
    .update(body)
    .digest("hex")
}

describe("handleFblInbound", () => {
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
