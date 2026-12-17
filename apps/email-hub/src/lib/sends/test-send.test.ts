import { beforeEach, describe, expect, it, vi } from "vitest"

const getDb = vi.hoisted(() => vi.fn())
const sendTemplateTest = vi.hoisted(() => vi.fn())

vi.mock("@workspace/db/client", () => ({ getDb }))
vi.mock("@/lib/templates/test-send", () => ({
  sendTemplateTest,
}))

import { sendFormTestSend } from "./test-send"

const VERSION_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d44"
const TEMPLATE_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d55"
const OFFER_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d66"

describe("sendFormTestSend", () => {
  beforeEach(() => {
    getDb.mockReset()
    sendTemplateTest.mockReset()
    getDb.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: VERSION_ID, templateId: TEMPLATE_ID }],
          }),
        }),
      }),
    })
    sendTemplateTest.mockImplementation(async (input: { email: string }) => ({
      message_id: `msg-${input.email}`,
      status: "queued",
      environment: "test",
      httpStatus: 202,
    }))
  })

  it("queues a test message for each allowlisted address", async () => {
    const result = await sendFormTestSend(
      {
        templateVersionId: VERSION_ID,
        offerId: OFFER_ID,
        unsubscribeMode: "custom",
        customUnsubscribeUrl: "https://autoinsurance.quotifii.com/unsubscribe",
        emails: ["sami@bigdropsmarketing.com", "yash@bigdropsmarketing.com"],
      },
      { userId: "user-1" }
    )
    expect(result.results).toHaveLength(2)
    expect(sendTemplateTest).toHaveBeenCalledTimes(2)
    expect(sendTemplateTest).toHaveBeenCalledWith(
      expect.objectContaining({
        templateId: TEMPLATE_ID,
        versionId: VERSION_ID,
        offerId: OFFER_ID,
        email: "sami@bigdropsmarketing.com",
        persistRecipient: false,
        unsubscribeMode: "custom",
        customUnsubscribeUrl: "https://autoinsurance.quotifii.com/unsubscribe",
        mergeData: expect.objectContaining({ first_name: "Maria" }),
      }),
      { userId: "user-1" }
    )
  })

  it("rejects emails outside the allowlist", async () => {
    await expect(
      sendFormTestSend(
        {
          templateVersionId: VERSION_ID,
          offerId: null,
          emails: ["outsider@example.com"],
        },
        { userId: "user-1" }
      )
    ).rejects.toMatchObject({ status: 422 })
    expect(sendTemplateTest).not.toHaveBeenCalled()
  })

  it("rejects an empty selection", async () => {
    await expect(
      sendFormTestSend(
        {
          templateVersionId: VERSION_ID,
          offerId: null,
          emails: [],
        },
        { userId: "user-1" }
      )
    ).rejects.toMatchObject({ status: 422 })
  })
})
