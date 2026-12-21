import { describe, expect, it, vi } from "vitest"

import {
  FBL_PARSE_JOB_NAME,
  FBL_PARSE_JOB_OPTIONS,
  FBL_QUEUE_NAME,
  enqueueFblParseJob,
} from "./fbl-queue.js"

describe("enqueueFblParseJob", () => {
  it("enqueues a parse job with id, exponential backoff, and optional valid request_id", async () => {
    const add = vi.fn().mockResolvedValue({ id: "msg-1" })

    await enqueueFblParseJob(
      { add },
      "msg-1",
      "11111111-1111-4111-8111-111111111111"
    )

    expect(FBL_QUEUE_NAME).toBe("fbl")
    expect(add).toHaveBeenCalledWith(
      FBL_PARSE_JOB_NAME,
      {
        id: "msg-1",
        request_id: "11111111-1111-4111-8111-111111111111",
      },
      {
        jobId: "msg-1",
        ...FBL_PARSE_JOB_OPTIONS,
      }
    )
    expect(FBL_PARSE_JOB_OPTIONS.attempts).toBe(5)
    expect(FBL_PARSE_JOB_OPTIONS.backoff).toEqual({
      type: "exponential",
      delay: 5000,
    })
  })
})
