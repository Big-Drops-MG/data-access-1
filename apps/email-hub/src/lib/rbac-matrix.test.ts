import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const redirect = vi.hoisted(() => vi.fn())
const consumeStaffRateLimitFromEnv = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("next/navigation", () => ({ redirect }))
vi.mock("@/lib/auth/staff-rate-limit", () => ({
  consumeStaffRateLimitFromEnv,
}))

import type { SessionUser } from "@/lib/auth"
import {
  assertStaffApiCaller,
  requireMachineCaller,
} from "@/lib/auth/require-machine"
import { requireRole, requireRoleForPage } from "@/lib/auth/require-role"
import { buildLoginPath } from "@/lib/login/login-path"
import {
  STAFF_API_MIN_ROLE,
  STAFF_PAGE_MIN_ROLE,
  minRoleForStaffApi,
  minRoleForStaffPage,
  staffAccessOutcome,
} from "@/lib/permission-map"
import { APP_ROLES, type AppRole } from "@/lib/permissions"

const SAMPLE_ID = "019a0000-0000-7000-8000-000000000001"
const PREVIOUS_AUTH_URL = process.env.BETTER_AUTH_URL

function user(role: AppRole): SessionUser {
  return {
    id: `user-${role}`,
    email: `${role}@example.com`,
    name: role,
    image: null,
    role,
    jobTitle: "Web Developer",
    twoFactorEnabled: true,
  }
}

function concretePath(patternPath: string): string {
  return patternPath.replaceAll("*", SAMPLE_ID)
}

const STAFF_API_CASES = Object.entries(STAFF_API_MIN_ROLE).map(
  ([key, minRole]) => {
    const space = key.indexOf(" ")
    const method = key.slice(0, space)
    const patternPath = key.slice(space + 1)
    return {
      key,
      method,
      patternPath,
      path: concretePath(patternPath),
      minRole,
    }
  }
)

const STAFF_PAGE_CASES = Object.entries(STAFF_PAGE_MIN_ROLE).map(
  ([patternPath, minRole]) => ({
    patternPath,
    path: concretePath(patternPath),
    minRole,
  })
)

const API_MATRIX = STAFF_API_CASES.flatMap((row) =>
  ([null, ...APP_ROLES] as const).map((principal) => ({
    ...row,
    principal,
    expected: staffAccessOutcome(principal, row.minRole),
  }))
)

const PAGE_MATRIX = STAFF_PAGE_CASES.flatMap((row) =>
  ([null, ...APP_ROLES] as const).map((principal) => ({
    ...row,
    principal,
    expected: staffAccessOutcome(principal, row.minRole),
  }))
)

const SD4_API_EXPECTATIONS: ReadonlyArray<{
  method: string
  path: string
  sd4MinRole: AppRole
  approvedDeviation?: true
}> = [
  { method: "GET", path: "/api/dashboard", sd4MinRole: "viewer" },
  { method: "GET", path: "/api/reports/sending", sd4MinRole: "viewer" },
  { method: "GET", path: "/api/sends", sd4MinRole: "viewer" },
  { method: "POST", path: "/api/sends", sd4MinRole: "operator" },
  { method: "DELETE", path: `/api/sends/${SAMPLE_ID}`, sd4MinRole: "operator" },
  {
    method: "POST",
    path: "/api/email-routes",
    sd4MinRole: "admin",
    approvedDeviation: true,
  },
  {
    method: "POST",
    path: "/api/senders",
    sd4MinRole: "admin",
    approvedDeviation: true,
  },
  { method: "POST", path: "/api/domains", sd4MinRole: "admin" },
  {
    method: "POST",
    path: `/api/domains/${SAMPLE_ID}/check`,
    sd4MinRole: "operator",
    approvedDeviation: true,
  },
  { method: "POST", path: "/api/templates", sd4MinRole: "operator" },
  { method: "POST", path: "/api/offers", sd4MinRole: "admin" },
  { method: "GET", path: "/api/suppressions", sd4MinRole: "viewer" },
  { method: "POST", path: "/api/suppressions", sd4MinRole: "operator" },
  {
    method: "POST",
    path: `/api/suppressions/${SAMPLE_ID}/remove`,
    sd4MinRole: "admin",
  },
  {
    method: "GET",
    path: "/api/feedback",
    sd4MinRole: "operator",
    approvedDeviation: true,
  },
  {
    method: "GET",
    path: "/api/audit-log",
    sd4MinRole: "admin",
    approvedDeviation: true,
  },
  { method: "GET", path: "/api/admin/users", sd4MinRole: "admin" },
  {
    method: "POST",
    path: `/api/admin/users/${SAMPLE_ID}/two-factor/reset`,
    sd4MinRole: "admin",
  },
]

describe("RBAC matrix (SD#16.3 / T-115)", () => {
  beforeEach(() => {
    getSession.mockReset()
    redirect.mockReset()
    consumeStaffRateLimitFromEnv.mockReset()
    consumeStaffRateLimitFromEnv.mockResolvedValue("ok")
    redirect.mockImplementation((url: string) => {
      throw new Error(`REDIRECT:${url}`)
    })
    process.env.BETTER_AUTH_URL = "http://localhost:3000"
  })

  afterEach(() => {
    if (PREVIOUS_AUTH_URL === undefined) {
      delete process.env.BETTER_AUTH_URL
    } else {
      process.env.BETTER_AUTH_URL = PREVIOUS_AUTH_URL
    }
  })

  it("covers every STAFF_API_MIN_ROLE entry with a concrete path", () => {
    expect(STAFF_API_CASES.length).toBeGreaterThan(40)
    for (const row of STAFF_API_CASES) {
      expect(minRoleForStaffApi(row.method, row.path)).toBe(row.minRole)
    }
  })

  it("covers every STAFF_PAGE_MIN_ROLE entry with a concrete path", () => {
    expect(STAFF_PAGE_CASES.length).toBeGreaterThan(10)
    for (const row of STAFF_PAGE_CASES) {
      expect(minRoleForStaffPage(row.path)).toBe(row.minRole)
    }
  })

  it.each(API_MATRIX.filter((row) => row.expected === "allow"))(
    "API $method $path as $principal → allow",
    async ({ method, path, minRole, principal }) => {
      expect(minRoleForStaffApi(method, path)).toBe(minRole)
      getSession.mockResolvedValue(user(principal as AppRole))
      await expect(requireRole(minRole)).resolves.toMatchObject({
        role: principal,
      })
    }
  )

  it.each(API_MATRIX.filter((row) => row.expected === "unauthorized"))(
    "API $method $path as null → unauthorized",
    async ({ method, path, minRole }) => {
      expect(minRoleForStaffApi(method, path)).toBe(minRole)
      getSession.mockResolvedValue(null)
      await expect(requireRole(minRole)).rejects.toMatchObject({
        status: 401,
      })
    }
  )

  it.each(API_MATRIX.filter((row) => row.expected === "forbidden"))(
    "API $method $path as $principal → forbidden",
    async ({ method, path, minRole, principal }) => {
      expect(minRoleForStaffApi(method, path)).toBe(minRole)
      getSession.mockResolvedValue(user(principal as AppRole))
      await expect(requireRole(minRole)).rejects.toMatchObject({
        status: 403,
      })
    }
  )

  it.each(PAGE_MATRIX.filter((row) => row.principal === null))(
    "page $path as null → unauthorized",
    async ({ path, minRole }) => {
      expect(minRoleForStaffPage(path)).toBe(minRole)
      getSession.mockResolvedValue(null)
      await expect(
        requireRoleForPage(minRole, { nextPath: path })
      ).rejects.toThrow(`REDIRECT:${buildLoginPath({ next: path })}`)
    }
  )

  it.each(
    PAGE_MATRIX.filter(
      (row) => row.principal !== null && row.expected === "allow"
    )
  )(
    "page $path as $principal → allow",
    async ({ path, minRole, principal }) => {
      expect(minRoleForStaffPage(path)).toBe(minRole)
      getSession.mockResolvedValue(user(principal as AppRole))
      await expect(requireRoleForPage(minRole)).resolves.toEqual({
        user: expect.objectContaining({ role: principal }),
      })
    }
  )

  it.each(
    PAGE_MATRIX.filter(
      (row) => row.principal !== null && row.expected === "forbidden"
    )
  )(
    "page $path as $principal → forbidden",
    async ({ path, minRole, principal }) => {
      expect(minRoleForStaffPage(path)).toBe(minRole)
      getSession.mockResolvedValue(user(principal as AppRole))
      await expect(requireRoleForPage(minRole)).resolves.toEqual({
        forbidden: true,
      })
    }
  )

  it("rejects machine keys on staff APIs", () => {
    expect(() =>
      assertStaffApiCaller(
        new Request("http://localhost:3000/api/dashboard", {
          headers: { "X-Key-Id": "k1" },
        })
      )
    ).toThrow(
      expect.objectContaining({
        status: 401,
        code: "unauthorized",
      })
    )
  })

  it("rejects sessions on /api/ext", async () => {
    getSession.mockResolvedValue(user("admin"))
    await expect(
      requireMachineCaller(
        new Request("http://localhost:3000/api/ext/emails/send")
      )
    ).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    })
  })

  it("requires machine auth when no session calls /api/ext", async () => {
    getSession.mockResolvedValue(null)
    await expect(
      requireMachineCaller(
        new Request("http://localhost:3000/api/ext/emails/send")
      )
    ).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    })
  })

  it.each(SD4_API_EXPECTATIONS.filter((row) => !row.approvedDeviation))(
    "SD#4 $method $path maps to $sd4MinRole",
    ({ method, path, sd4MinRole }) => {
      expect(minRoleForStaffApi(method, path)).toBe(sd4MinRole)
    }
  )

  it.each(SD4_API_EXPECTATIONS.filter((row) => row.approvedDeviation))(
    "SD#4 approved deviation $method $path differs from $sd4MinRole",
    ({ method, path, sd4MinRole }) => {
      const actual = minRoleForStaffApi(method, path)
      expect(actual).not.toBeNull()
      expect(actual).not.toBe(sd4MinRole)
    }
  )
})
