import { describe, expect, it, vi } from "vitest"

import {
  AROHAA_FEEDBACK_DEFAULT_PATH,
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

  it("rejects missing base URL", () => {
    expect(() =>
      createArohaaFeedbackClient({
        apiKey: "secret",
        baseUrl: "   ",
      })
    ).toThrow(ArohaaFeedbackClientError)
  })

  it("normalizes custom paths without a leading slash", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ items: [SUBMISSION], next_cursor: null })
    )
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      path: "custom/submissions",
      fetchImpl,
    })

    await client.listSubmissions()
    expect(String(fetchImpl.mock.calls[0]![0])).toContain(
      "https://arohaa.example/custom/submissions?"
    )
  })

  it("falls back to the default path when path is blank", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ items: [SUBMISSION], next_cursor: null })
    )
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      path: "  ",
      fetchImpl,
    })

    await client.listSubmissions({ limit: 0 })
    const url = String(fetchImpl.mock.calls[0]![0])
    expect(url).toContain(AROHAA_FEEDBACK_DEFAULT_PATH)
    expect(url).toContain("limit=1")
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

  it("maps fetch failures to retryable http errors", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(async () => {
        throw new Error("network down")
      }),
    })

    await expect(client.listSubmissions()).rejects.toMatchObject({
      code: "http",
      retryable: true,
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

  it("marks 4xx responses as non-retryable", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(async () => new Response("nope", { status: 401 })),
    })

    await expect(client.listSubmissions()).rejects.toMatchObject({
      code: "http",
      status: 401,
      retryable: false,
    })
  })

  it("rejects invalid JSON bodies", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(
        async () =>
          new Response("not-json", {
            status: 200,
            headers: { "content-type": "application/json" },
          })
      ),
    })

    await expect(client.listSubmissions()).rejects.toMatchObject({
      code: "invalid_response",
    })
  })

  it("skips invalid item bodies instead of failing the page", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(async () =>
        Response.json({
          items: [{ bad: true }, SUBMISSION],
          next_cursor: "cursor-next",
        })
      ),
    })

    await expect(client.listSubmissions()).resolves.toEqual({
      items: [SUBMISSION],
      next_cursor: "cursor-next",
    })
  })

  it("skips submissions missing both email and external_user_id", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(async () =>
        Response.json({
          items: [
            {
              submission_id: "sub_missing_identity",
              email: "  ",
              external_user_id: null,
              answers: { rating: "ok" },
              submitted_at: "2026-12-04T12:00:00.000Z",
            },
          ],
          next_cursor: null,
        })
      ),
    })

    await expect(client.listSubmissions()).resolves.toEqual({
      items: [],
      next_cursor: null,
    })
  })

  it("keeps dirty emails by clearing them when external_user_id is present", async () => {
    const client = createArohaaFeedbackClient({
      apiKey: "secret",
      baseUrl: "https://arohaa.example",
      fetchImpl: vi.fn(async () =>
        Response.json({
          items: [
            {
              submission_id: "sub_dirty_email",
              email: "Gedegaxx@att..net",
              external_user_id: "user-1",
              answers: { zip: "92325" },
              submitted_at: "2026-09-30T23:59:39.200Z",
            },
          ],
          next_cursor: null,
        })
      ),
    })

    await expect(client.listSubmissions()).resolves.toEqual({
      items: [
        {
          submission_id: "sub_dirty_email",
          email: null,
          external_user_id: "user-1",
          answers: { zip: "92325" },
          submitted_at: "2026-09-30T23:59:39.200Z",
        },
      ],
      next_cursor: null,
    })
  })
})
