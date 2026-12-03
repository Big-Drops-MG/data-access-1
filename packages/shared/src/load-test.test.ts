import { createHash, createHmac } from "node:crypto"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  LOAD_TEST_MIN_CLIENTS_FOR_FULL_RATE,
  percentileNearestRank,
  readLoadTestConfig,
  runLoadTest,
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

  it("parses clients and preflight flag", () => {
    vi.stubEnv("LOAD_BASE_URL", "https://dev.example.com")
    vi.stubEnv("LOAD_CLIENTS_JSON", JSON.stringify([CLIENT_A, CLIENT_B]))
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379")
    const config = readLoadTestConfig(process.env, ["--preflight"])
    expect(config.preflightOnly).toBe(true)
    expect(config.clients).toHaveLength(2)
    expect(config.rps).toBe(50)
    expect(config.durationMs).toBe(600_000)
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
})
