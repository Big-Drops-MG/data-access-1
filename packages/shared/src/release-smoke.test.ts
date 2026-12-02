import { createHash, createHmac } from "node:crypto"

import type { Database } from "@workspace/db/client"
import { describe, expect, it, vi } from "vitest"

import {
  findSmokeDeliveryEvent,
  SMOKE_DELIVERY_QUERY,
} from "./release-smoke-delivery.js"
import {
  classifySmokeEvent,
  loadActiveSeedAddress,
  readReleaseSmokeConfig,
  RELEASE_SMOKE_POLL_MS,
  RELEASE_SMOKE_WAIT_MS,
  runReleaseSmoke,
  type ReleaseSmokeConfig,
  type ReleaseSmokeDeps,
} from "./release-smoke.js"

const KEY_ID = "019a0000-0000-7000-8000-0000000000aa"
const SECRET = "smoke-secret"
const MESSAGE_ID = "019a0000-0000-7000-8000-0000000000bb"
const SEED = "seed.one@example.com"

function config(
  overrides: Partial<ReleaseSmokeConfig> = {}
): ReleaseSmokeConfig {
  return {
    baseUrl: "https://hub.example.com",
    apiKeyId: KEY_ID,
    apiSecret: SECRET,
    emailType: "thank_you",
    waitMs: RELEASE_SMOKE_WAIT_MS,
    pollMs: RELEASE_SMOKE_POLL_MS,
    ...overrides,
  }
}

function clock() {
  let now = 0
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms
    },
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function seedDb(rows: Array<{ address: string }>): Database {
  return {
    select() {
      return {
        from() {
          return {
            where() {
              return {
                orderBy() {
                  return {
                    limit() {
                      return Promise.resolve(rows)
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

describe("readReleaseSmokeConfig", () => {
  it("requires the hub origin and machine credentials", () => {
    expect(() => readReleaseSmokeConfig({})).toThrow(/SMOKE_BASE_URL/)
  })

  it("defaults the email type and keeps the 60s wait", () => {
    const parsed = readReleaseSmokeConfig({
      SMOKE_BASE_URL: "https://hub.example.com",
      SMOKE_API_KEY_ID: KEY_ID,
      SMOKE_API_SECRET: SECRET,
      SMOKE_SEED_ADDRESS: "Seed.One@Example.com",
    })

    expect(parsed).toMatchObject({
      baseUrl: "https://hub.example.com",
      apiKeyId: KEY_ID,
      emailType: "thank_you",
      seedAddress: SEED,
      waitMs: 60_000,
      pollMs: 2_000,
    })
  })

  it("rejects a base URL that is not an origin", () => {
    expect(() =>
      readReleaseSmokeConfig({
        SMOKE_BASE_URL: "https://hub.example.com/app",
        SMOKE_API_KEY_ID: KEY_ID,
        SMOKE_API_SECRET: SECRET,
      })
    ).toThrow(/origin/)
  })

  it("rejects a base URL with a query, hash, credentials, or a non-http scheme", () => {
    const env = {
      SMOKE_API_KEY_ID: KEY_ID,
      SMOKE_API_SECRET: SECRET,
    }
    for (const baseUrl of [
      "not a url",
      "ftp://hub.example.com",
      "https://user:pass@hub.example.com",
      "https://hub.example.com/?q=1",
      "https://hub.example.com/#top",
    ]) {
      expect(() =>
        readReleaseSmokeConfig({ ...env, SMOKE_BASE_URL: baseUrl })
      ).toThrow(/SMOKE_BASE_URL/)
    }
  })

  it("parses optional send fields and rejects bad ones", () => {
    const parsed = readReleaseSmokeConfig({
      SMOKE_BASE_URL: " https://hub.example.com ",
      SMOKE_API_KEY_ID: KEY_ID,
      SMOKE_API_SECRET: ` ${SECRET} `,
      SMOKE_EMAIL_TYPE: " feedback_request ",
      SMOKE_SEED_ADDRESS: " ",
      SMOKE_OFFER_ID: ` ${KEY_ID} `,
      SMOKE_MERGE_JSON: JSON.stringify({
        first_name: "Ada",
        count: 1,
        ok: true,
      }),
    })

    expect(parsed).toMatchObject({
      baseUrl: "https://hub.example.com",
      apiSecret: SECRET,
      emailType: "feedback_request",
      offerId: KEY_ID,
      mergeData: { first_name: "Ada", count: 1, ok: true },
    })
    expect(parsed.seedAddress).toBeUndefined()

    const required = {
      SMOKE_BASE_URL: "https://hub.example.com",
      SMOKE_API_KEY_ID: KEY_ID,
      SMOKE_API_SECRET: SECRET,
    }
    expect(() =>
      readReleaseSmokeConfig({ ...required, SMOKE_EMAIL_TYPE: "welcome" })
    ).toThrow(/SMOKE_EMAIL_TYPE/)
    expect(() =>
      readReleaseSmokeConfig({
        ...required,
        SMOKE_SEED_ADDRESS: "not-an-email",
      })
    ).toThrow(/SMOKE_SEED_ADDRESS/)
    expect(() =>
      readReleaseSmokeConfig({ ...required, SMOKE_API_KEY_ID: "key" })
    ).toThrow(/SMOKE_API_KEY_ID/)
    expect(() =>
      readReleaseSmokeConfig({ ...required, SMOKE_OFFER_ID: "offer" })
    ).toThrow(/SMOKE_OFFER_ID/)
    expect(() =>
      readReleaseSmokeConfig({ ...required, SMOKE_MERGE_JSON: "{" })
    ).toThrow(/JSON object/)
    expect(() =>
      readReleaseSmokeConfig({
        ...required,
        SMOKE_MERGE_JSON: JSON.stringify({ "bad-name": 1 }),
      })
    ).toThrow(/merge-data/)
  })
})

describe("loadActiveSeedAddress", () => {
  it("returns the active seed address", async () => {
    await expect(
      loadActiveSeedAddress(seedDb([{ address: SEED }]))
    ).resolves.toBe(SEED)
  })

  it("fails when no active seed account exists", async () => {
    await expect(loadActiveSeedAddress(seedDb([]))).rejects.toThrow(
      "No active seed account"
    )
  })

  it("uses a preferred address and rejects a stored address that is not an email", async () => {
    await expect(
      loadActiveSeedAddress(seedDb([{ address: SEED }]), SEED)
    ).resolves.toBe(SEED)
    await expect(loadActiveSeedAddress(seedDb([]), SEED)).rejects.toThrow(
      /No active seed account matches/
    )
    await expect(
      loadActiveSeedAddress(seedDb([{ address: "not-an-email" }]))
    ).rejects.toThrow("Active seed account address is not a valid email")
  })
})

describe("classifySmokeEvent", () => {
  it("keeps delivery and the failure events", () => {
    expect(classifySmokeEvent("delivered")).toBe("delivered")
    expect(classifySmokeEvent("complaint")).toBe("complaint")
    expect(classifySmokeEvent("open")).toBeNull()
    expect(classifySmokeEvent(undefined)).toBeNull()
  })
})

describe("runReleaseSmoke", () => {
  it("checks readiness, queues one send, and returns when delivery lands", async () => {
    const time = clock()
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        const href = String(url)
        if (href.endsWith("/api/ready")) {
          return jsonResponse(200, { ok: true })
        }
        const raw = String(init?.body)
        const timestamp = new Headers(init?.headers).get("x-timestamp") ?? ""
        const expected = createHmac("sha256", SECRET)
          .update(
            [
              timestamp,
              "POST",
              "/api/ext/emails/send",
              createHash("sha256").update(raw).digest("hex"),
            ].join(".")
          )
          .digest("hex")
        expect(new Headers(init?.headers).get("x-signature")).toBe(expected)
        expect(new Headers(init?.headers).get("x-key-id")).toBe(KEY_ID)
        expect(JSON.parse(raw)).toMatchObject({
          to: SEED,
          email_type: "thank_you",
          external_user_id: "release-smoke",
        })
        return jsonResponse(202, { message_id: MESSAGE_ID, status: "queued" })
      }
    )
    const lookupDelivery = vi.fn(async () =>
      time.now() >= 4_000 ? ("delivered" as const) : null
    )

    const result = await runReleaseSmoke(config(), {
      fetch: fetchImpl as ReleaseSmokeDeps["fetch"],
      loadSeedAddress: async () => SEED,
      lookupDelivery,
      now: time.now,
      sleep: time.sleep,
      idempotencyKey: () => "release-smoke-fixed",
    })

    expect(result).toEqual({
      ok: true,
      ready: true,
      message_id: MESSAGE_ID,
      seed: "se***@example.com",
      email_type: "thank_you",
      event_type: "delivered",
      waited_ms: 4_000,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(lookupDelivery).toHaveBeenCalledWith(MESSAGE_ID)
  })

  it("exits the flow when readiness fails", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(503, {
        error: { code: "unavailable", message: "Service unavailable" },
      })
    )
    const loadSeedAddress = vi.fn()

    await expect(
      runReleaseSmoke(config(), {
        fetch: fetchImpl as ReleaseSmokeDeps["fetch"],
        loadSeedAddress,
        lookupDelivery: async () => null,
      })
    ).rejects.toThrow(/Readiness check failed: HTTP 503/)
    expect(loadSeedAddress).not.toHaveBeenCalled()
  })

  it("rejects a send that was not queued", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/api/ready")) {
        return jsonResponse(200, { ok: true })
      }
      return jsonResponse(200, { message_id: MESSAGE_ID, status: "skipped" })
    })
    const lookupDelivery = vi.fn()

    await expect(
      runReleaseSmoke(config(), {
        fetch: fetchImpl as ReleaseSmokeDeps["fetch"],
        loadSeedAddress: async () => SEED,
        lookupDelivery,
      })
    ).rejects.toThrow(/Test send failed: HTTP 200/)
    expect(lookupDelivery).not.toHaveBeenCalled()
  })

  it("fails immediately when ClickHouse records a bounce", async () => {
    const time = clock()
    const sleep = vi.fn(time.sleep)

    await expect(
      runReleaseSmoke(config(), {
        fetch: readyAndQueued(),
        loadSeedAddress: async () => SEED,
        lookupDelivery: async () => "bounce_hard",
        now: time.now,
        sleep,
      })
    ).rejects.toThrow(`Delivery failed for message ${MESSAGE_ID}: bounce_hard`)
    expect(sleep).not.toHaveBeenCalled()
  })

  it("sends optional offer and merge data", async () => {
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/api/ready")) {
          return jsonResponse(200, { ok: true })
        }
        expect(JSON.parse(String(init?.body))).toMatchObject({
          offer_id: KEY_ID,
          merge_data: { first_name: "Ada" },
        })
        return jsonResponse(202, { message_id: MESSAGE_ID, status: "queued" })
      }
    )

    await expect(
      runReleaseSmoke(
        config({
          offerId: KEY_ID,
          mergeData: { first_name: "Ada" },
          waitMs: 0,
        }),
        {
          fetch: fetchImpl as ReleaseSmokeDeps["fetch"],
          loadSeedAddress: async () => SEED,
          lookupDelivery: async () => "delivered",
          now: () => 0,
          sleep: async () => undefined,
        }
      )
    ).resolves.toMatchObject({ message_id: MESSAGE_ID })
  })

  it("reports transport, body, and payload failures", async () => {
    await expect(
      runReleaseSmoke(config(), {
        fetch: (async () => {
          throw new Error("socket hang up")
        }) as ReleaseSmokeDeps["fetch"],
        loadSeedAddress: async () => SEED,
        lookupDelivery: async () => null,
      })
    ).rejects.toThrow("Readiness check failed: socket hang up")

    await expect(
      runReleaseSmoke(config(), {
        fetch: (async () =>
          new Response("not-json", {
            status: 200,
          })) as ReleaseSmokeDeps["fetch"],
        loadSeedAddress: async () => SEED,
        lookupDelivery: async () => null,
      })
    ).rejects.toThrow("HTTP 200 body was not JSON")

    for (const body of [null, "ok", { ok: false }]) {
      await expect(
        runReleaseSmoke(config(), {
          fetch: (async () =>
            jsonResponse(200, body)) as ReleaseSmokeDeps["fetch"],
          loadSeedAddress: async () => SEED,
          lookupDelivery: async () => null,
        })
      ).rejects.toThrow('HTTP 200 body was not {"ok":true}')
    }

    await expect(
      runReleaseSmoke(config(), {
        fetch: (async () =>
          new Response("", { status: 503 })) as ReleaseSmokeDeps["fetch"],
        loadSeedAddress: async () => SEED,
        lookupDelivery: async () => null,
      })
    ).rejects.toThrow("Readiness check failed: HTTP 503")

    await expect(
      runReleaseSmoke(config(), {
        fetch: (async (url: string | URL | Request) => {
          if (String(url).endsWith("/api/ready")) {
            return jsonResponse(200, { ok: true })
          }
          throw "down"
        }) as ReleaseSmokeDeps["fetch"],
        loadSeedAddress: async () => SEED,
        lookupDelivery: async () => null,
      })
    ).rejects.toThrow("Test send failed: down")

    await expect(
      runReleaseSmoke(config(), {
        fetch: (async (url: string | URL | Request) => {
          if (String(url).endsWith("/api/ready")) {
            return jsonResponse(200, { ok: true })
          }
          return new Response("not-json", { status: 202 })
        }) as ReleaseSmokeDeps["fetch"],
        loadSeedAddress: async () => SEED,
        lookupDelivery: async () => null,
      })
    ).rejects.toThrow("HTTP 202 body was not JSON")

    for (const body of [
      null,
      { message_id: "nope", status: "queued" },
      { message_id: MESSAGE_ID, status: "sent" },
    ]) {
      await expect(
        runReleaseSmoke(config(), {
          fetch: (async (url: string | URL | Request) => {
            if (String(url).endsWith("/api/ready")) {
              return jsonResponse(200, { ok: true })
            }
            return jsonResponse(202, body)
          }) as ReleaseSmokeDeps["fetch"],
          loadSeedAddress: async () => SEED,
          lookupDelivery: async () => null,
        })
      ).rejects.toThrow(/HTTP 202 body was not a/)
    }
  })

  it("fails when no delivery event arrives within 60 seconds", async () => {
    const time = clock()

    await expect(
      runReleaseSmoke(config({ waitMs: 60_000, pollMs: 2_000 }), {
        fetch: readyAndQueued(),
        loadSeedAddress: async () => SEED,
        lookupDelivery: async () => null,
        now: time.now,
        sleep: time.sleep,
      })
    ).rejects.toThrow(
      `No delivered event for message ${MESSAGE_ID} within 60000ms`
    )
    expect(time.now()).toBe(60_000)
  })
})

describe("findSmokeDeliveryEvent", () => {
  it("queries email_events for the queued message", async () => {
    const query = vi.fn(async () => [{ event_type: "delivered" }])

    await expect(findSmokeDeliveryEvent(MESSAGE_ID, query)).resolves.toBe(
      "delivered"
    )
    expect(SMOKE_DELIVERY_QUERY).toContain("emailhub.email_events")
    expect(query).toHaveBeenCalledWith(
      SMOKE_DELIVERY_QUERY,
      expect.objectContaining({
        messageId: MESSAGE_ID,
        eventTypes: [
          "delivered",
          "bounce_hard",
          "bounce_soft",
          "complaint",
          "reject",
        ],
      })
    )
  })
})

function readyAndQueued(): ReleaseSmokeDeps["fetch"] {
  return (async (url: string | URL | Request) => {
    if (String(url).endsWith("/api/ready")) {
      return jsonResponse(200, { ok: true })
    }
    return jsonResponse(202, { message_id: MESSAGE_ID, status: "queued" })
  }) as ReleaseSmokeDeps["fetch"]
}
