import type { Database } from "@workspace/db/client"
import { EVENTS_JOB_NAME, type EventsQueue } from "@workspace/shared"
import { describe, expect, it, vi } from "vitest"

import { enqueueHubUnsubscribeEvent } from "./unsubscribe-event"

const MESSAGE_ID = "0192f6c0-7a3e-7c1e-9d2b-3f6a5b8c1d44"
const SES_MESSAGE_ID = "0100018f-unsub-test@email.amazonses.com"

function fakeDbForMessage(
  row: { id: string; sesMessageId: string | null } | null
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
                orderBy() {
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
      }
    },
  } as unknown as Database
}

describe("enqueueHubUnsubscribeEvent", () => {
  it("enqueues an unsubscribe event for a v1 message target", async () => {
    const add = vi.fn(async () => undefined)
    const queue = { add } as unknown as EventsQueue
    const now = new Date("2026-12-10T15:00:00.000Z")

    const ok = await enqueueHubUnsubscribeEvent(
      fakeDbForMessage({ id: MESSAGE_ID, sesMessageId: SES_MESSAGE_ID }),
      {
        target: { kind: "message", messageId: MESSAGE_ID },
        userAgent: "Mozilla/5.0",
        requestId: "req-1",
        now,
      },
      queue
    )

    expect(ok).toBe(true)
    expect(add).toHaveBeenCalledWith(
      EVENTS_JOB_NAME,
      expect.objectContaining({
        sns_message_id: `hub-unsub-${MESSAGE_ID}`,
        message_id: MESSAGE_ID,
        request_id: "req-1",
        event_type: "unsubscribe",
        records: [
          expect.objectContaining({
            event_type: "unsubscribe",
            event_time: now.toISOString(),
            ses_message_id: SES_MESSAGE_ID,
            user_agent: "Mozilla/5.0",
          }),
        ],
      }),
      expect.objectContaining({
        jobId: `hub-unsub-${MESSAGE_ID}`,
      })
    )
  })

  it("enqueues an unsubscribe event for a v2 offer target", async () => {
    const add = vi.fn(async () => undefined)
    const queue = { add } as unknown as EventsQueue

    const ok = await enqueueHubUnsubscribeEvent(
      fakeDbForMessage({ id: MESSAGE_ID, sesMessageId: SES_MESSAGE_ID }),
      {
        target: {
          kind: "offer",
          recipientId: "01900000-0000-7000-8000-000000000001",
          offerId: "01900000-0000-7000-8000-000000000002",
          sendId: "01900000-0000-7000-8000-000000000003",
        },
      },
      queue
    )

    expect(ok).toBe(true)
    expect(add).toHaveBeenCalledOnce()
  })

  it("returns false when no sent message with ses_message_id is found", async () => {
    const add = vi.fn(async () => undefined)
    const queue = { add } as unknown as EventsQueue

    const ok = await enqueueHubUnsubscribeEvent(
      fakeDbForMessage(null),
      { target: { kind: "message", messageId: MESSAGE_ID } },
      queue
    )

    expect(ok).toBe(false)
    expect(add).not.toHaveBeenCalled()
  })

  it("treats duplicate job errors as success", async () => {
    const add = vi.fn(async () => {
      throw new Error("Job already exists")
    })
    const queue = { add } as unknown as EventsQueue

    const ok = await enqueueHubUnsubscribeEvent(
      fakeDbForMessage({ id: MESSAGE_ID, sesMessageId: SES_MESSAGE_ID }),
      { target: { kind: "message", messageId: MESSAGE_ID } },
      queue
    )

    expect(ok).toBe(true)
  })
})
