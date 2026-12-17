import { beforeEach, describe, expect, it, vi } from "vitest"

const requireSendsStaffAccess = vi.hoisted(() => vi.fn())
const sendFormTestSend = vi.hoisted(() => vi.fn())

vi.mock("@/lib/sends/staff-access", () => ({
  requireSendsStaffAccess,
}))
vi.mock("@/lib/sends/test-send", () => ({
  sendFormTestSend,
}))

import { POST } from "./route"

const VERSION_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d44"

function post(body: unknown): Request {
  return new Request("http://localhost/api/sends/test-send", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-request-id": "req-send-test-1",
    },
    body: JSON.stringify(body),
  })
}

describe("POST /api/sends/test-send", () => {
  beforeEach(() => {
    requireSendsStaffAccess.mockReset()
    requireSendsStaffAccess.mockResolvedValue({
      id: "user-1",
      email: "sami@bigdropsmarketing.com",
    })
    sendFormTestSend.mockReset()
    sendFormTestSend.mockResolvedValue({
      results: [
        {
          email: "sami@bigdropsmarketing.com",
          message_id: "msg-1",
          status: "queued",
          environment: "test",
        },
      ],
    })
  })

  it("queues test sends for allowlisted emails", async () => {
    const response = await POST(
      post({
        template_version_id: VERSION_ID,
        emails: ["sami@bigdropsmarketing.com"],
      })
    )
    expect(response.status).toBe(202)
    await expect(response.json()).resolves.toEqual({
      results: [
        {
          email: "sami@bigdropsmarketing.com",
          message_id: "msg-1",
          status: "queued",
          environment: "test",
        },
      ],
    })
    expect(sendFormTestSend).toHaveBeenCalledWith(
      {
        templateVersionId: VERSION_ID,
        offerId: null,
        senderId: null,
        unsubscribeMode: undefined,
        customUnsubscribeUrl: null,
        emails: ["sami@bigdropsmarketing.com"],
      },
      expect.objectContaining({ userId: "user-1" })
    )
  })

  it("forwards custom unsubscribe settings from the form", async () => {
    const response = await POST(
      post({
        template_version_id: VERSION_ID,
        unsubscribe_mode: "custom",
        custom_unsubscribe_url:
          "https://autoinsurance.quotifii.com/unsubscribe",
        emails: ["sami@bigdropsmarketing.com"],
      })
    )
    expect(response.status).toBe(202)
    expect(sendFormTestSend).toHaveBeenCalledWith(
      expect.objectContaining({
        unsubscribeMode: "custom",
        customUnsubscribeUrl: "https://autoinsurance.quotifii.com/unsubscribe",
      }),
      expect.objectContaining({ userId: "user-1" })
    )
  })
})
