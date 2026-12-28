import { describe, expect, it, vi } from "vitest"

import { parseFeedbackFields, processFblParseJob } from "./fbl-parse.js"

const ARF_SAMPLE = [
  "Authentication-Results: mx.cloudflare.net; spf=pass;",
  " dmarc=pass header.from=arf.mail.yahoo.com",
  "From: <feedback@arf.mail.yahoo.com>",
  "To: <complaint@fbl.dataaccess1.net>",
  "Subject: FW: Test offer",
  "MIME-Version: 1.0",
  'Content-Type: multipart/report; report-type=feedback-report; boundary="b1"',
  "",
  "--b1",
  "Content-Type: text/plain",
  "",
  "This is an email abuse report.",
  "",
  "--b1",
  "Content-Type: message/feedback-report",
  "",
  "Feedback-Type: abuse",
  "User-Agent: Yahoo!-Mail-Feedback/2.0",
  "Version: 0.1",
  "Arrival-Date: Fri, 18 Dec 2026 10:00:00 +0000",
  "Source-IP: 192.0.2.1",
  "Reported-Domain: e.quotifii.com",
  "",
  "--b1",
  "Content-Type: message/rfc822",
  "",
  "DKIM-Signature: v=1; a=rsa-sha256; d=amazonses.com; s=ses; b=aaa",
  "DKIM-Signature: v=1; a=rsa-sha256; d=e.quotifii.com; s=sel; b=xxx",
  "Message-ID: <test-123@e.quotifii.com>",
  "X-EH-ID: test-send-123",
  "From: offers@e.quotifii.com",
  "To: redacted@yahoo.com",
  "Subject: Test offer",
  "",
  "Hello",
  "--b1--",
  "",
].join("\r\n")

const NORMAL_HTML_EMAIL = [
  "From: Yahoo Sender Hub <noreply@yahooinc.com>",
  "To: complaint@fbl.dataaccess1.net",
  "Subject: Confirm your CFL enrollment",
  "MIME-Version: 1.0",
  'Content-Type: multipart/alternative; boundary="alt1"',
  "",
  "--alt1",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Confirm here: https://senders.yahooinc.com/confirm?token=abc",
  "",
  "--alt1",
  "Content-Type: text/html; charset=utf-8",
  "",
  '<p>Confirm: <a href="https://senders.yahooinc.com/confirm?token=abc">Click</a></p>',
  "",
  "--alt1--",
  "",
].join("\r\n")

function makeDb(
  raw: string | null,
  options: { existingComplaint?: boolean } = {}
) {
  const updatedRows: Record<string, unknown>[] = []
  const insertedComplaints: Record<string, unknown>[] = []

  const db = {
    query: {
      fblMessages: {
        findFirst: vi
          .fn()
          .mockResolvedValue(
            raw === null ? undefined : { id: "msg-1", raw, kind: "pending" }
          ),
      },
      fblComplaints: {
        findFirst: vi
          .fn()
          .mockResolvedValue(
            options.existingComplaint ? { id: "cmp-existing" } : undefined
          ),
      },
    },
    update: vi.fn(() => ({
      set: vi.fn((values: Record<string, unknown>) => {
        updatedRows.push(values)
        return { where: vi.fn().mockResolvedValue(undefined) }
      }),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((values: Record<string, unknown>) => {
        insertedComplaints.push(values)
        return Promise.resolve(undefined)
      }),
    })),
  }

  return { db: db as never, updatedRows, insertedComplaints }
}

describe("parseFeedbackFields", () => {
  it("parses and unfolds multi-line ARF headers", () => {
    const parsed = parseFeedbackFields(
      "Feedback-Type: abuse\r\nArrival-Date: Fri, 18 Dec 2026\r\n 10:00:00 +0000\r\nReported-Domain: e.quotifii.com\r\n"
    )
    expect(parsed["feedback-type"]).toBe("abuse")
    expect(parsed["arrival-date"]).toBe("Fri, 18 Dec 2026 10:00:00 +0000")
    expect(parsed["reported-domain"]).toBe("e.quotifii.com")
  })
})

describe("processFblParseJob", () => {
  it("classifies normal HTML emails as inbox and stores html/text", async () => {
    const { db, updatedRows, insertedComplaints } = makeDb(NORMAL_HTML_EMAIL)
    const suppress = vi.fn()

    const result = await processFblParseJob({ id: "msg-1" }, { db, suppress })

    expect(result).toEqual({ outcome: "inbox", messageId: "msg-1" })
    expect(insertedComplaints).toHaveLength(0)
    expect(suppress).not.toHaveBeenCalled()
    expect(updatedRows).toHaveLength(1)
    expect(updatedRows[0]).toMatchObject({
      kind: "inbox",
      subject: "Confirm your CFL enrollment",
      error: null,
    })
    expect(String(updatedRows[0]!.fromAddr)).toContain("noreply@yahooinc.com")
    expect(String(updatedRows[0]!.html)).toContain(
      "https://senders.yahooinc.com/confirm"
    )
    expect(String(updatedRows[0]!.text)).toContain("Confirm here:")
  })

  it("parses ARF complaint, prefers non-amazonses DKIM domain, and records complaint row", async () => {
    const { db, updatedRows, insertedComplaints } = makeDb(ARF_SAMPLE)
    const suppress = vi.fn().mockResolvedValue({
      suppressed: false,
      created: false,
      messageId: null,
      recipientId: null,
    })

    const result = await processFblParseJob({ id: "msg-1" }, { db, suppress })

    expect(result).toEqual({
      outcome: "complaint",
      messageId: "msg-1",
      ehId: "test-send-123",
      dkimDomain: "e.quotifii.com",
      suppressed: false,
    })
    expect(suppress).toHaveBeenCalledWith("test-send-123", "yahoo-complaint")
    expect(insertedComplaints).toHaveLength(1)
    expect(insertedComplaints[0]).toMatchObject({
      messageId: "msg-1",
      feedbackType: "abuse",
      arrivalDate: "Fri, 18 Dec 2026 10:00:00 +0000",
      sourceIp: "192.0.2.1",
      reportedDomain: "e.quotifii.com",
      dkimDomain: "e.quotifii.com",
      originalMessageId: "<test-123@e.quotifii.com>",
      ehId: "test-send-123",
      suppressedAt: null,
    })
    expect(updatedRows[0]).toMatchObject({
      kind: "complaint",
      subject: "FW: Test offer",
      error: null,
    })
  })

  it("sets suppressedAt when suppressByEhId suppresses a matched send", async () => {
    const { db, insertedComplaints } = makeDb(ARF_SAMPLE)
    const suppress = vi.fn().mockResolvedValue({
      suppressed: true,
      created: true,
      messageId: "11111111-1111-4111-8111-111111111111",
      recipientId: "22222222-2222-4222-8222-222222222222",
    })

    const result = await processFblParseJob({ id: "msg-1" }, { db, suppress })

    expect(result).toMatchObject({ outcome: "complaint", suppressed: true })
    expect(insertedComplaints[0]!.suppressedAt).toBeInstanceOf(Date)
  })

  it.each([
    ARF_SAMPLE.replace("Feedback-Type: abuse", "Feedback-Type: not-spam"),
    ARF_SAMPLE.replace("feedback@arf.mail.yahoo.com", "other@example.com"),
    ARF_SAMPLE.replace("dmarc=pass", "dmarc=fail"),
    `Authentication-Results: mx.cloudflare.net; dmarc=fail\r\n${ARF_SAMPLE}`,
    ARF_SAMPLE.replace("mx.cloudflare.net", "unknown.example"),
  ])(
    "retains unverified or non-abuse reports without automatic suppression (%#)",
    async (raw) => {
      const { db, insertedComplaints } = makeDb(raw)
      const suppress = vi.fn()
      await processFblParseJob({ id: "msg-1" }, { db, suppress })
      expect(suppress).not.toHaveBeenCalled()
      expect(insertedComplaints[0]?.suppressedAt).toBeNull()
    }
  )

  it("stores error on fbl_messages and rethrows when ARF parts are missing", async () => {
    const brokenArf = [
      "From: feedback@arf.mail.yahoo.com",
      "Subject: Broken",
      'Content-Type: multipart/report; report-type=feedback-report; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/plain",
      "",
      "No feedback-report or rfc822 attachments.",
      "--b1--",
      "",
    ].join("\r\n")
    const { db, updatedRows } = makeDb(brokenArf)

    await expect(processFblParseJob({ id: "msg-1" }, { db })).rejects.toThrow(
      "ARF parts missing"
    )

    expect(updatedRows).toContainEqual({ error: "ARF parts missing" })
  })

  it("returns missing when the message row does not exist", async () => {
    const { db, updatedRows } = makeDb(null)

    const result = await processFblParseJob({ id: "missing-id" }, { db })

    expect(result).toEqual({ outcome: "missing" })
    expect(updatedRows).toHaveLength(0)
  })

  it("handles minimal plain-text inbox messages without html, from, or subject", async () => {
    const { db, updatedRows } = makeDb("\r\nPlain text only")

    const result = await processFblParseJob({ id: "msg-1" }, { db })

    expect(result).toEqual({ outcome: "inbox", messageId: "msg-1" })
    expect(updatedRows[0]).toEqual({
      kind: "inbox",
      fromAddr: null,
      subject: null,
      html: null,
      text: "Plain text only",
      error: null,
    })
  })

  it("handles an empty inbox payload with null text and html", async () => {
    const { db, updatedRows } = makeDb("")

    const result = await processFblParseJob({ id: "msg-1" }, { db })

    expect(result).toEqual({ outcome: "inbox", messageId: "msg-1" })
    expect(updatedRows[0]).toEqual({
      kind: "inbox",
      fromAddr: null,
      subject: null,
      html: null,
      text: null,
      error: null,
    })
  })

  it("parses text/rfc822-headers ARF reports with missing optional fields and empty X-EH-ID", async () => {
    const minimalArf = [
      'Content-Type: multipart/report; report-type=feedback-report; boundary="b2"',
      "",
      "--b2",
      "Content-Type: message/feedback-report",
      "",
      "Version: 0.1",
      "",
      "--b2",
      "Content-Type: text/rfc822-headers",
      "",
      "X-EH-ID:   ",
      "From: offers@e.quotifii.com",
      "",
      "--b2--",
      "",
    ].join("\r\n")
    const { db, updatedRows, insertedComplaints } = makeDb(minimalArf)
    const suppress = vi.fn()

    const result = await processFblParseJob({ id: "msg-1" }, { db, suppress })

    expect(result).toEqual({
      outcome: "complaint",
      messageId: "msg-1",
      ehId: null,
      dkimDomain: null,
      suppressed: false,
    })
    expect(suppress).not.toHaveBeenCalled()
    expect(insertedComplaints[0]).toEqual({
      messageId: "msg-1",
      feedbackType: null,
      arrivalDate: null,
      sourceIp: null,
      reportedDomain: null,
      dkimDomain: null,
      originalMessageId: null,
      ehId: null,
      suppressedAt: null,
    })
    expect(updatedRows[0]).toEqual({
      kind: "complaint",
      fromAddr: null,
      subject: null,
      error: null,
    })
  })

  it("falls back to amazonses.com when it is the only DKIM signature and uses default suppressByEhId", async () => {
    const sesOnlyArf = ARF_SAMPLE.replace(
      "DKIM-Signature: v=1; a=rsa-sha256; d=e.quotifii.com; s=sel; b=xxx\r\n",
      ""
    )
    const { db, insertedComplaints } = makeDb(sesOnlyArf)

    const result = await processFblParseJob({ id: "msg-1" }, { db })

    expect(result).toEqual({
      outcome: "complaint",
      messageId: "msg-1",
      ehId: "test-send-123",
      dkimDomain: "amazonses.com",
      suppressed: false,
    })
    expect(insertedComplaints[0]!.dkimDomain).toBe("amazonses.com")
  })

  it("skips duplicate fbl_complaints insert on retry and records non-Error throws", async () => {
    const { db, insertedComplaints } = makeDb(ARF_SAMPLE, {
      existingComplaint: true,
    })
    const suppress = vi.fn().mockResolvedValue({
      suppressed: false,
      created: false,
      messageId: null,
      recipientId: null,
    })

    await processFblParseJob({ id: "msg-1" }, { db, suppress })
    expect(insertedComplaints).toHaveLength(0)

    const failing = makeDb(ARF_SAMPLE)
    const badSuppress = vi.fn().mockRejectedValue("db exploded")
    await expect(
      processFblParseJob(
        { id: "msg-1" },
        { db: failing.db, suppress: badSuppress }
      )
    ).rejects.toBe("db exploded")
    expect(failing.updatedRows).toContainEqual({ error: "db exploded" })
  })
})
