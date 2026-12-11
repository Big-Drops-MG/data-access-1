import { afterEach, describe, expect, it, vi } from "vitest"

import {
  DIGITAL_BULLDOGS_DEFAULT_BASE_URL,
  DIGITAL_BULLDOGS_LIST_PATH,
  type DigitalBulldogsClientError,
  buildDigitalBulldogsListUrl,
  createDigitalBulldogsClient,
  parseDigitalBulldogsSeedCsv,
  resolveDigitalBulldogsApiKey,
  splitFullName,
} from "./digital-bulldogs-client.js"

describe("digital bulldogs client helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("builds the static CSV list URL with key query", () => {
    const url = buildDigitalBulldogsListUrl({
      apiKey: "C78-test-key",
      baseUrl: DIGITAL_BULLDOGS_DEFAULT_BASE_URL,
    })
    expect(url).toContain(DIGITAL_BULLDOGS_LIST_PATH)
    expect(url).toContain("listorder=static")
    expect(url).toContain("format=csv")
    expect(url).toContain("key=C78-test-key")
  })

  it("resolves legacy Digital_Bulldogs env alias", () => {
    vi.stubEnv("Digital_Bulldogs", "legacy-key")
    expect(resolveDigitalBulldogsApiKey({})).toBe("legacy-key")
    expect(
      resolveDigitalBulldogsApiKey({ DIGITAL_BULLDOGS_API_KEY: "primary" })
    ).toBe("primary")
  })

  it("splits full names", () => {
    expect(splitFullName("Oda Fulda")).toEqual({
      firstName: "Oda",
      lastName: "Fulda",
    })
    expect(splitFullName("Madonna")).toEqual({
      firstName: "Madonna",
      lastName: null,
    })
    expect(splitFullName("  ")).toEqual({ firstName: null, lastName: null })
  })

  it("parses CSV with Email and Full Name columns", () => {
    const rows = parseDigitalBulldogsSeedCsv(
      'Email,"Full Name"\nalice@example.com,"Alice Example"\nbob@example.com,"Bob"\nbad\n'
    )
    expect(rows).toEqual([
      { email: "alice@example.com", fullName: "Alice Example" },
      { email: "bob@example.com", fullName: "Bob" },
    ])
  })

  it("dedupes emails case-insensitively", () => {
    const rows = parseDigitalBulldogsSeedCsv(
      'Email,"Full Name"\nAlice@Example.com,"A"\nalice@example.com,"B"\n'
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.email).toBe("alice@example.com")
    expect(rows[0]?.fullName).toBe("B")
  })

  it("fetches and parses seed list via client", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response('Email,"Full Name"\nseed@example.com,"Seed User"\n', {
        status: 200,
        headers: { "content-type": "text/csv" },
      })
    })
    const client = createDigitalBulldogsClient({
      apiKey: "k",
      fetch: fetchImpl,
    })
    const rows = await client.fetchSeedList()
    expect(rows).toEqual([{ email: "seed@example.com", fullName: "Seed User" }])
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it("throws retryable error on HTTP 500", async () => {
    const client = createDigitalBulldogsClient({
      apiKey: "k",
      fetch: async () => new Response("nope", { status: 500 }),
    })
    await expect(client.fetchSeedList()).rejects.toMatchObject({
      name: "DigitalBulldogsClientError",
      code: "http",
      retryable: true,
      status: 500,
    } satisfies Partial<DigitalBulldogsClientError>)
  })
})
