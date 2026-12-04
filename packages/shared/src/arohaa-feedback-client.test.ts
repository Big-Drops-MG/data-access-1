import { describe, expect, it, vi } from "vitest"

import {
  ArohaaFeedbackClientError,
  createArohaaFeedbackClient,
} from "./arohaa-feedback-client.js"

const SUBMISSION = {
  submission_id: "sub_1",
  email: "ada@example.com",
  answers: { rating: "good" },
  submitted_at: "2026-12-04T12:00:00.000Z",
}

describe("createArohaaFeedbackClient", () => {
  it("rejects missing API key", () => {
    expect(() =>
      createArohaaFeedbackClient({
        apiKey: " ",
        baseUrl: "https://arohaa.example",
      })
    ).toThrow(ArohaaFeedbackClientError)
  })

  it("lists submissions with bearer auth and since cursor", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        items: [SUBMISSION],
        next_cursor: "cursor-2",
      })
    )

    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example/",
      fetchImpl,
    })

    const result = await client.listSubmissions({
      since: new Date("2026-12-01T00:00:00.000Z"),
      cursor: "cursor-1",
      limit: 50,
    })

    expect(result.items).toHaveLength(1)
    expect(result.next_cursor).toBe("cursor-2")
    expect(fetchImpl).toHaveBeenCalledOnce()
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(String(url)).toContain(
      "https://arohaa.example/v1/feedback-submissions?"
    )
    expect(String(url)).toContain("since=2026-12-01T00%3A00%3A00.000Z")
    expect(String(url)).toContain("cursor=cursor-1")
    expect(String(url)).toContain("limit=50")
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer secret",
    })
  })

  it("maps non-OK responses to retryable http errors", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(async () => new Response("nope", { status: 503 })),
    })

    await expect(client.listSubmissions()).rejects.toMatchObject({
      code: "http",
      status: 503,
      retryable: true,
    })
  })

  it("rejects invalid response bodies", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(async () => Response.json({ items: [{ bad: true }] })),
    })

    await expect(client.listSubmissions()).rejects.toMatchObject({
      code: "invalid_response",
    })
  })
})
