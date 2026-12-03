import { createHash, createHmac } from "node:crypto"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  LOAD_TEST_MIN_CLIENTS_FOR_FULL_RATE,
  checkMailpitCanary,
  percentileNearestRank,
  readLoadTestConfig,
  runLoadTest,
  runLoadTestPreflight,
  scheduleArrivalOffsetsMs,
  signMachineRequest,
  type LoadQueueSnapshot,
  type LoadTestConfig,
  type LoadTestDeps,
} from "./load-test.js"

const CLIENT_A = {
  id: "019a0000-0000-7000-8000-0000000000aa",
  secret: "test-secret-aaaaaaaa",
}
const CLIENT_B = {
  id: "019a0000-0000-7000-8000-0000000000bb",
  secret: "test-secret-bbbbbbbb",
}

function sixClients() {
  return Array.from(
    { length: LOAD_TEST_MIN_CLIENTS_FOR_FULL_RATE },
    (_, i) => ({
      id: `019a0000-0000-7000-8000-0000000000${i}${i}`,
      secret: `test-secret-${i}-abcdefgh`,
    })
  )
}

function idleQueue(): LoadQueueSnapshot {
  return {
    waiting: 0,
    active: 0,
    delayed: 0,
    paused: 0,
    prioritized: 0,
    failed: 0,
    isPaused: false,
  }
}

describe("signMachineRequest", () => {
  it("matches the documented HMAC vector", () => {
    const body = '{"to":"a@example.com"}'
    const timestamp = "1700000000"
    const expected = createHmac("sha256", "secret")
      .update(
        [
          timestamp,
          "POST",
          "/api/ext/emails/send",
          createHash("sha256").update(body).digest("hex"),
        ].join(".")
      )
      .digest("hex")
    expect(
      signMachineRequest({
        secret: "secret",
        timestamp,
        method: "post",
        pathWithQuery: "/api/ext/emails/send",
        body,
      })
    ).toBe(expected)
  })
})

describe("scheduleArrivalOffsetsMs", () => {
  it("schedules one arrival every 20ms for 50 rps", () => {
    const offsets = scheduleArrivalOffsetsMs(50, 1_000)
    expect(offsets).toHaveLength(50)
    expect(offsets[0]).toBe(0)
    expect(offsets[1]).toBe(20)
    expect(offsets[49]).toBe(980)
  })

  it("rejects non-positive rps or duration", () => {
    expect(() => scheduleArrivalOffsetsMs(0, 1_000)).toThrow(/rps/)
    expect(() => scheduleArrivalOffsetsMs(50, 0)).toThrow(/durationMs/)
  })
})

describe("percentileNearestRank", () => {
  it("returns nearest-rank p95", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(percentileNearestRank(values, 95)).toBe(95)
    expect(percentileNearestRank([], 95)).toBeNull()
  })
})

describe("readLoadTestConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  function stubRequired() {
    vi.stubEnv("LOAD_BASE_URL", "https://dev.example.com")
    vi.stubEnv("LOAD_CLIENTS_JSON", JSON.stringify([CLIENT_A, CLIENT_B]))
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379")
  }

  it("parses clients and preflight flag", () => {
    stubRequired()
    const config = readLoadTestConfig(process.env, ["--preflight"])
    expect(config.preflightOnly).toBe(true)
    expect(config.clients).toHaveLength(2)
    expect(config.rps).toBe(50)
    expect(config.durationMs).toBe(600_000)
  })

  it("parses optional load fields", () => {
    stubRequired()
    vi.stubEnv("LOAD_EMAIL_TYPE", "engagement")
    vi.stubEnv("LOAD_RPS", "25")
    vi.stubEnv("LOAD_DURATION_MS", "2000")
    vi.stubEnv("LOAD_OFFER_ID", "019a0000-0000-7000-8000-0000000000ff")
    vi.stubEnv("LOAD_MERGE_JSON", JSON.stringify({ first_name: "Ada" }))
    vi.stubEnv("LOAD_MAILPIT_URL", "http://127.0.0.1:8025")
    vi.stubEnv("LOAD_RECIPIENT_DOMAIN", "Example.ORG")
    vi.stubEnv("LOAD_RUN_ID", "custom-run")
    const config = readLoadTestConfig(process.env)
    expect(config).toMatchObject({
      emailType: "engagement",
      rps: 25,
      durationMs: 2000,
      offerId: "019a0000-0000-7000-8000-0000000000ff",
      mergeData: { first_name: "Ada" },
      mailpitUrl: "http://127.0.0.1:8025",
      recipientDomain: "example.org",
      runId: "custom-run",
      preflightOnly: false,
    })
  })

  it("rejects missing required env", () => {
    expect(() => readLoadTestConfig({})).toThrow(/Missing LOAD_BASE_URL/)
  })

  it("rejects invalid clients JSON", () => {
    stubRequired()
    vi.stubEnv("LOAD_CLIENTS_JSON", "{")
    expect(() => readLoadTestConfig(process.env)).toThrow(/valid JSON/)
  })

  it("rejects empty clients array", () => {
    stubRequired()
    vi.stubEnv("LOAD_CLIENTS_JSON", "[]")
    expect(() => readLoadTestConfig(process.env)).toThrow(/non-empty array/)
  })

  it("rejects invalid client shapes", () => {
    stubRequired()
    vi.stubEnv("LOAD_CLIENTS_JSON", JSON.stringify(["nope"]))
    expect(() => readLoadTestConfig(process.env)).toThrow(/must be an object/)
    vi.stubEnv(
      "LOAD_CLIENTS_JSON",
      JSON.stringify([{ id: "not-a-uuid", secret: "abcdefghijklmnop" }])
    )
    expect(() => readLoadTestConfig(process.env)).toThrow(/must be a UUID/)
    vi.stubEnv(
      "LOAD_CLIENTS_JSON",
      JSON.stringify([{ id: CLIENT_A.id, secret: "short" }])
    )
    expect(() => readLoadTestConfig(process.env)).toThrow(/secret/)
  })

  it("rejects invalid base URL shapes", () => {
    stubRequired()
    vi.stubEnv("LOAD_BASE_URL", "not-a-url")
    expect(() => readLoadTestConfig(process.env)).toThrow(/http\(s\) origin/)
    vi.stubEnv("LOAD_BASE_URL", "ftp://dev.example.com")
    expect(() => readLoadTestConfig(process.env)).toThrow(/http\(s\) origin/)
    vi.stubEnv("LOAD_BASE_URL", "https://user:pass@dev.example.com")
    expect(() => readLoadTestConfig(process.env)).toThrow(/credentials/)
    vi.stubEnv("LOAD_BASE_URL", "https://dev.example.com/api")
    expect(() => readLoadTestConfig(process.env)).toThrow(/no path/)
  })

  it("rejects invalid email type, numbers, offer id, merge, and domain", () => {
    stubRequired()
    vi.stubEnv("LOAD_EMAIL_TYPE", "promo")
    expect(() => readLoadTestConfig(process.env)).toThrow(/LOAD_EMAIL_TYPE/)
    vi.stubEnv("LOAD_EMAIL_TYPE", "thank_you")
    vi.stubEnv("LOAD_RPS", "0")
    expect(() => readLoadTestConfig(process.env)).toThrow(/LOAD_RPS/)
    vi.stubEnv("LOAD_RPS", "50")
    vi.stubEnv("LOAD_OFFER_ID", "bad")
    expect(() => readLoadTestConfig(process.env)).toThrow(/LOAD_OFFER_ID/)
    vi.stubEnv("LOAD_OFFER_ID", "")
    vi.stubEnv("LOAD_MERGE_JSON", "{")
    expect(() => readLoadTestConfig(process.env)).toThrow(/LOAD_MERGE_JSON/)
    vi.stubEnv("LOAD_MERGE_JSON", JSON.stringify({ "bad-key": "x" }))
    expect(() => readLoadTestConfig(process.env)).toThrow(/merge-data/)
    vi.stubEnv("LOAD_MERGE_JSON", "")
    vi.stubEnv("LOAD_RECIPIENT_DOMAIN", "local")
    expect(() => readLoadTestConfig(process.env)).toThrow(
      /LOAD_RECIPIENT_DOMAIN/
    )
  })
})

describe("checkMailpitCanary", () => {
  it("returns true when the recipient is present", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        messages: [{ To: [{ Address: "ada@example.com" }] }],
      })
    ) as typeof fetch
    await expect(
      checkMailpitCanary({
        mailpitUrl: "http://127.0.0.1:8025/",
        runId: "run",
        to: "ada@example.com",
        fetchImpl,
      })
    ).resolves.toBe(true)
  })

  it("returns false on non-ok, miss, or network failure", async () => {
    await expect(
      checkMailpitCanary({
        mailpitUrl: "http://127.0.0.1:8025",
        runId: "run",
        to: "ada@example.com",
        fetchImpl: vi.fn(
          async () => new Response("nope", { status: 500 })
        ) as typeof fetch,
      })
    ).resolves.toBe(false)
    await expect(
      checkMailpitCanary({
        mailpitUrl: "http://127.0.0.1:8025",
        runId: "run",
        to: "ada@example.com",
        fetchImpl: vi.fn(async () =>
          Response.json({
            messages: [{ To: [{ Address: "other@example.com" }] }],
          })
        ) as typeof fetch,
      })
    ).resolves.toBe(false)
    await expect(
      checkMailpitCanary({
        mailpitUrl: "http://127.0.0.1:8025",
        runId: "run",
        to: "ada@example.com",
        fetchImpl: vi.fn(async () => {
          throw new Error("down")
        }) as typeof fetch,
      })
    ).resolves.toBe(false)
  })
})

describe("runLoadTestPreflight", () => {
  it("returns a sample queued message when ready and idle", async () => {
    const deps: LoadTestDeps = {
      fetch: vi.fn(async (input) => {
        const url = String(input)
        if (url.endsWith("/api/ready")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        return new Response(
          JSON.stringify({
            message_id: "019a0000-0000-7000-8000-000000000099",
            status: "queued",
          }),
          { status: 202 }
        )
      }) as typeof fetch,
      createQueueObserver: () => ({
        getSnapshot: async () => idleQueue(),
        close: async () => undefined,
      }),
    }
    await expect(
      runLoadTestPreflight(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 1000,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "preflight-ok",
        },
        deps
      )
    ).resolves.toMatchObject({
      ready: true,
      sample_message_id: "019a0000-0000-7000-8000-000000000099",
    })
  })

  it("rejects paused or busy queues and failed sends", async () => {
    const readyFetch = vi.fn(async (input) => {
      const url = String(input)
      if (url.endsWith("/api/ready")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      return new Response("nope", { status: 500 })
    }) as typeof fetch

    await expect(
      runLoadTestPreflight(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 1000,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "preflight-paused",
        },
        {
          fetch: readyFetch,
          createQueueObserver: () => ({
            getSnapshot: async () => ({ ...idleQueue(), isPaused: true }),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/paused/)

    await expect(
      runLoadTestPreflight(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 1000,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "preflight-busy",
        },
        {
          fetch: readyFetch,
          createQueueObserver: () => ({
            getSnapshot: async () => ({ ...idleQueue(), waiting: 2 }),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/not idle/)

    await expect(
      runLoadTestPreflight(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 1000,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "preflight-fail",
        },
        {
          fetch: readyFetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/Preflight send failed/)

    await expect(
      runLoadTestPreflight(
        {
          baseUrl: "https://dev.example.com",
          clients: [],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 1000,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "preflight-empty",
        },
        {
          fetch: readyFetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/at least one client/)

    await expect(
      runLoadTestPreflight(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 1000,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "preflight-timeout",
        },
        {
          fetch: vi.fn(async (input) => {
            const url = String(input)
            if (url.endsWith("/api/ready")) {
              return new Response(JSON.stringify({ ok: true }), { status: 200 })
            }
            const error = new Error("aborted")
            error.name = "TimeoutError"
            throw error
          }) as typeof fetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/status=n\/a/)
  })
})

describe("runLoadTest", () => {
  it("fails validity when a single client is rate-limited with fast 429s", async () => {
    const snapshots = [idleQueue(), idleQueue()]
    const deps: LoadTestDeps = {
      fetch: vi.fn(async (input) => {
        const url = String(input)
        if (url.endsWith("/api/ready")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        return new Response(
          JSON.stringify({ error: { code: "rate_limited" } }),
          {
            status: 429,
          }
        )
      }) as typeof fetch,
      createQueueObserver: () => ({
        getSnapshot: async () => snapshots.shift() ?? idleQueue(),
        close: async () => undefined,
      }),
      now: (() => {
        let t = 0
        return () => {
          t += 1
          return t
        }
      })(),
      sleep: async () => undefined,
    }

    const config: LoadTestConfig = {
      baseUrl: "https://dev.example.com",
      clients: [CLIENT_A],
      redisUrl: "redis://127.0.0.1:6379",
      emailType: "thank_you",
      rps: 50,
      durationMs: 40,
      drainTimeoutMs: 120_000,
      drainPollMs: 1,
      recipientDomain: "loadtest.local",
      runId: "run-rate-limit",
    }

    const result = await runLoadTest(config, deps)
    expect(result.statuses.http429).toBe(2)
    expect(result.validity.enough_clients).toBe(false)
    expect(result.validity.sustained_without_rate_limit).toBe(false)
    expect(result.ok).toBe(false)
  })

  it("passes gates for queued 202 responses and drained queue", async () => {
    const clients = sixClients()
    let drained = false
    const deps: LoadTestDeps = {
      fetch: vi.fn(async (input) => {
        const url = String(input)
        if (url.endsWith("/api/ready")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        return new Response(
          JSON.stringify({
            message_id: "019a0000-0000-7000-8000-000000000099",
            status: "queued",
          }),
          { status: 202 }
        )
      }) as typeof fetch,
      createQueueObserver: () => ({
        getSnapshot: async () => {
          if (!drained) {
            drained = true
            return {
              ...idleQueue(),
              waiting: 1,
            }
          }
          return idleQueue()
        },
        close: async () => undefined,
      }),
      now: (() => {
        let t = 0
        return () => {
          const value = t
          t += 10
          return value
        }
      })(),
      sleep: async () => undefined,
    }

    const config: LoadTestConfig = {
      baseUrl: "https://dev.example.com",
      clients,
      redisUrl: "redis://127.0.0.1:6379",
      emailType: "thank_you",
      rps: 50,
      durationMs: 100,
      drainTimeoutMs: 120_000,
      drainPollMs: 1,
      recipientDomain: "loadtest.local",
      runId: "run-pass",
    }

    const result = await runLoadTest(config, deps)
    expect(result.statuses.queued202).toBe(5)
    expect(result.gates.no_5xx).toBe(true)
    expect(result.gates.drain_within_120s).toBe(true)
    expect(result.validity.enough_clients).toBe(true)
    expect(result.ok).toBe(true)
  })

  it("keeps delayed jobs from counting as drained", async () => {
    const deps: LoadTestDeps = {
      fetch: vi.fn(async (input) => {
        const url = String(input)
        if (url.endsWith("/api/ready")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        return new Response(
          JSON.stringify({
            message_id: "019a0000-0000-7000-8000-000000000099",
            status: "queued",
          }),
          { status: 202 }
        )
      }) as typeof fetch,
      createQueueObserver: () => ({
        getSnapshot: async () => ({
          ...idleQueue(),
          delayed: 3,
        }),
        close: async () => undefined,
      }),
      now: (() => {
        let t = 0
        return () => {
          const value = t
          t += 60_000
          return value
        }
      })(),
      sleep: async () => undefined,
    }

    const result = await runLoadTest(
      {
        baseUrl: "https://dev.example.com",
        clients: sixClients(),
        redisUrl: "redis://127.0.0.1:6379",
        emailType: "thank_you",
        rps: 50,
        durationMs: 20,
        drainTimeoutMs: 120_000,
        drainPollMs: 1,
        recipientDomain: "loadtest.local",
        runId: "run-delayed",
      },
      deps
    )
    expect(result.drain_ms).toBeNull()
    expect(result.gates.drain_within_120s).toBe(false)
    expect(result.ok).toBe(false)
  })

  it("counts 5xx, 4xx, 200, timeout, network, and malformed 202", async () => {
    const responses = [
      new Response("err", { status: 503 }),
      new Response("bad", { status: 400 }),
      new Response("{}", { status: 200 }),
      "timeout",
      "network",
      new Response("{not-json", { status: 202 }),
      new Response(
        JSON.stringify({ message_id: "not-a-uuid", status: "queued" }),
        { status: 202 }
      ),
      new Response("redirect", { status: 302 }),
    ] as const
    let index = 0
    const deps: LoadTestDeps = {
      fetch: vi.fn(async (input) => {
        const url = String(input)
        if (url.endsWith("/api/ready")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        const next = responses[index] ?? responses[responses.length - 1]
        index += 1
        if (next === "timeout") {
          throw new Error("The operation was aborted")
        }
        if (next === "network") {
          throw "ECONNRESET"
        }
        return next
      }) as typeof fetch,
      createQueueObserver: () => ({
        getSnapshot: async () => idleQueue(),
        close: async () => undefined,
      }),
      now: (() => {
        let t = 0
        return () => {
          const value = t
          t += 5
          return value
        }
      })(),
      sleep: async () => undefined,
    }

    const result = await runLoadTest(
      {
        baseUrl: "https://dev.example.com",
        clients: sixClients(),
        redisUrl: "redis://127.0.0.1:6379",
        emailType: "feedback_request",
        rps: 50,
        durationMs: 160,
        drainTimeoutMs: 120_000,
        drainPollMs: 1,
        offerId: "019a0000-0000-7000-8000-0000000000ff",
        mergeData: { first_name: "Ada" },
        recipientDomain: "loadtest.local",
        runId: "run-status",
      },
      deps
    )
    expect(result.statuses.http5xx).toBeGreaterThan(0)
    expect(result.statuses.http4xx).toBeGreaterThan(0)
    expect(result.statuses.http200).toBeGreaterThan(0)
    expect(result.statuses.timeout).toBeGreaterThan(0)
    expect(result.statuses.networkError).toBeGreaterThan(0)
    expect(result.statuses.other).toBeGreaterThanOrEqual(3)
    expect(result.gates.no_5xx).toBe(false)
    expect(result.ok).toBe(false)
  })

  it("fails when mailpit canary misses and when readiness fails", async () => {
    await expect(
      runLoadTest(
        {
          baseUrl: "https://dev.example.com",
          clients: sixClients(),
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 20,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "run-ready-fail",
        },
        {
          fetch: vi.fn(
            async () => new Response("down", { status: 503 })
          ) as typeof fetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/Readiness check failed/)

    const result = await runLoadTest(
      {
        baseUrl: "https://dev.example.com",
        clients: sixClients(),
        redisUrl: "redis://127.0.0.1:6379",
        emailType: "thank_you",
        rps: 50,
        durationMs: 40,
        drainTimeoutMs: 120_000,
        drainPollMs: 1,
        mailpitUrl: "http://127.0.0.1:8025",
        recipientDomain: "loadtest.local",
        runId: "run-mailpit-miss",
      },
      {
        fetch: vi.fn(async (input) => {
          const url = String(input)
          if (url.endsWith("/api/ready")) {
            return new Response(JSON.stringify({ ok: true }), { status: 200 })
          }
          return new Response(
            JSON.stringify({
              message_id: "019a0000-0000-7000-8000-000000000099",
              status: "queued",
            }),
            { status: 202 }
          )
        }) as typeof fetch,
        createQueueObserver: () => ({
          getSnapshot: async () => idleQueue(),
          close: async () => undefined,
        }),
        now: (() => {
          let t = 0
          return () => {
            const value = t
            t += 10
            return value
          }
        })(),
        sleep: async () => undefined,
        checkMailpitCanary: async () => false,
      }
    )
    expect(result.mailpit_canary_ok).toBe(false)
    expect(result.ok).toBe(false)
  })

  it("rejects a paused queue before scheduling", async () => {
    await expect(
      runLoadTest(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 20,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "run-paused",
        },
        {
          fetch: vi.fn(
            async () =>
              new Response(JSON.stringify({ ok: true }), { status: 200 })
          ) as typeof fetch,
          createQueueObserver: () => ({
            getSnapshot: async () => ({ ...idleQueue(), isPaused: true }),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/paused/)
  })

  it("rejects an empty client list while scheduling", async () => {
    await expect(
      runLoadTest(
        {
          baseUrl: "https://dev.example.com",
          clients: [],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 20,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "run-empty-clients",
        },
        {
          fetch: vi.fn(
            async () =>
              new Response(JSON.stringify({ ok: true }), { status: 200 })
          ) as typeof fetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
          sleep: async () => undefined,
        }
      )
    ).rejects.toThrow(/at least one client/)
  })

  it("rejects readiness network and invalid body failures", async () => {
    await expect(
      runLoadTest(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 20,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "run-ready-network",
        },
        {
          fetch: vi.fn(async () => {
            throw "boom"
          }) as typeof fetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/Readiness check failed/)

    await expect(
      runLoadTest(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 20,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "run-ready-body",
        },
        {
          fetch: vi.fn(
            async () => new Response("not-json", { status: 200 })
          ) as typeof fetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/ok":true/)

    await expect(
      runLoadTest(
        {
          baseUrl: "https://dev.example.com",
          clients: [CLIENT_A],
          redisUrl: "redis://127.0.0.1:6379",
          emailType: "thank_you",
          rps: 50,
          durationMs: 20,
          drainTimeoutMs: 120_000,
          drainPollMs: 1,
          recipientDomain: "loadtest.local",
          runId: "run-ready-false",
        },
        {
          fetch: vi.fn(
            async () =>
              new Response(JSON.stringify({ ok: false }), { status: 200 })
          ) as typeof fetch,
          createQueueObserver: () => ({
            getSnapshot: async () => idleQueue(),
            close: async () => undefined,
          }),
        }
      )
    ).rejects.toThrow(/ok":true/)
  })

  it("uses default sleep when deps.sleep is omitted", async () => {
    vi.useFakeTimers()
    let nowValue = 0
    const done = runLoadTest(
      {
        baseUrl: "https://dev.example.com",
        clients: sixClients(),
        redisUrl: "redis://127.0.0.1:6379",
        emailType: "thank_you",
        rps: 50,
        durationMs: 40,
        drainTimeoutMs: 1_000,
        drainPollMs: 5,
        recipientDomain: "loadtest.local",
        runId: "run-default-sleep",
      },
      {
        fetch: vi.fn(async (input) => {
          const url = String(input)
          if (url.endsWith("/api/ready")) {
            return new Response(JSON.stringify({ ok: true }), { status: 200 })
          }
          return new Response(
            JSON.stringify({
              message_id: "019a0000-0000-7000-8000-000000000099",
              status: "queued",
            }),
            { status: 202 }
          )
        }) as typeof fetch,
        createQueueObserver: () => ({
          getSnapshot: async () => idleQueue(),
          close: async () => undefined,
        }),
        now: () => nowValue,
      }
    )
    await Promise.resolve()
    nowValue = 0
    await vi.advanceTimersByTimeAsync(20)
    await vi.runAllTimersAsync()
    const result = await done
    vi.useRealTimers()
    expect(result.statuses.queued202).toBe(2)
  })
})

describe("createBullmqLoadQueueObserver", () => {
  it("reads counts and closes the queue", async () => {
    const close = vi.fn(async () => undefined)
    const getJobCounts = vi.fn(async () => ({
      waiting: 1,
      active: 2,
      delayed: 0,
      paused: 0,
      prioritized: 0,
      failed: 4,
    }))
    const isPaused = vi.fn(async () => false)
    vi.resetModules()
    vi.doMock("bullmq", () => ({
      Queue: class Queue {
        getJobCounts = getJobCounts
        isPaused = isPaused
        close = close
      },
    }))
    const { createBullmqLoadQueueObserver } = await import("./load-test.js")
    const observer = createBullmqLoadQueueObserver("redis://127.0.0.1:6379")
    await expect(observer.getSnapshot()).resolves.toMatchObject({
      waiting: 1,
      active: 2,
      failed: 4,
      isPaused: false,
    })
    await observer.close()
    expect(close).toHaveBeenCalledOnce()
    await observer.close()
    vi.doUnmock("bullmq")
    vi.resetModules()
  })
})
