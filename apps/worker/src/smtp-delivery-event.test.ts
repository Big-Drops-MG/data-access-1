import type { Database } from "@workspace/db/client"
import { EVENTS_JOB_NAME, type EventsQueue } from "@workspace/shared"
import { describe, expect, it, vi } from "vitest"

import {
  enqueueSmtpDeliveryEvent,
  smtpDeliveryJobId,
} from "./smtp-delivery-event.js"

const MESSAGE_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d44"
const PROVIDER_MESSAGE_ID =
  "<94b80c38-ca67-f477-2028-9ab3a9cc345c@smoke.localhost>"

function messageDb(
  row: {
    id: string
    status: string
    sesMessageId: string | null
  } | null
): Database {
  return {
    select() {
      return {
        from() {
          return {
            where() {
              return {
                limit() {
                  return Promise.resolve(row ? [row] : [])
                },
              }
            },
          }
        },
      }
    },
  } as unknown as Database
}

function queue() {
  const add = vi.fn(async () => undefined)
  return { queue: { add } as unknown as EventsQueue, add }
}

describe("enqueueSmtpDeliveryEvent", () => {
  it("enqueues a delivered event for an accepted SMTP message", async () => {
    const { queue: eventsQueue, add } = queue()
    const now = new Date("2026-12-02T14:04:11.547Z")

    await enqueueSmtpDeliveryEvent(
      messageDb({
        id: MESSAGE_ID,
        status: "sent",
        sesMessageId: PROVIDER_MESSAGE_ID,
      }),
      eventsQueue,
      MESSAGE_ID,
      now
    )

    expect(add).toHaveBeenCalledWith(
      EVENTS_JOB_NAME,
      expect.objectContaining({
        sns_message_id: smtpDeliveryJobId(MESSAGE_ID),
        message_id: MESSAGE_ID,
        event_type: "delivered",
        records: [
          expect.objectContaining({
            event_type: "sent",
            event_time: now.toISOString(),
            ses_message_id: PROVIDER_MESSAGE_ID,
          }),
          expect.objectContaining({
            event_type: "delivered",
            event_time: now.toISOString(),
            ses_message_id: PROVIDER_MESSAGE_ID,
            smtp_status: "250",
          }),
        ],
      }),
      expect.objectContaining({
        jobId: smtpDeliveryJobId(MESSAGE_ID),
      })
    )
  })

  it("does nothing until the message is marked sent", async () => {
    const { queue: eventsQueue, add } = queue()

    await enqueueSmtpDeliveryEvent(
      messageDb({
        id: MESSAGE_ID,
        status: "queued",
        sesMessageId: null,
      }),
      eventsQueue,
      MESSAGE_ID
    )

    expect(add).not.toHaveBeenCalled()
  })

  it("treats a duplicate delivery job as success", async () => {
    const { queue: eventsQueue, add } = queue()
    add.mockRejectedValueOnce(new Error("Job already exists"))

    await expect(
      enqueueSmtpDeliveryEvent(
        messageDb({
          id: MESSAGE_ID,
          status: "sent",
          sesMessageId: PROVIDER_MESSAGE_ID,
        }),
        eventsQueue,
        MESSAGE_ID
      )
    ).resolves.toBeUndefined()
  })
})
