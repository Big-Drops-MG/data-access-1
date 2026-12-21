import { ROLE_RANK, type AppRole } from "@/lib/permissions"

export const STAFF_API_MIN_ROLE: Readonly<Record<string, AppRole>> = {
  "GET /api/admin/users": "admin",
  "POST /api/admin/users/invitations": "admin",
  "DELETE /api/admin/users/invitations/*": "admin",
  "PATCH /api/admin/users/*": "admin",
  "DELETE /api/admin/users/*": "admin",
  "POST /api/admin/users/*/disable": "admin",
  "POST /api/admin/users/*/two-factor/reset": "admin",
  "GET /api/domains": "viewer",
  "POST /api/domains": "admin",
  "GET /api/domains/*": "viewer",
  "POST /api/domains/*/check": "operator",
  "PATCH /api/domains/*": "admin",
  "DELETE /api/domains/*": "admin",
  "GET /api/email-categories": "viewer",
  "POST /api/email-categories": "operator",
  "PATCH /api/email-categories/*": "operator",
  "GET /api/offers": "viewer",
  "POST /api/offers": "admin",
  "GET /api/offers/*": "viewer",
  "PATCH /api/offers/*": "admin",
  "POST /api/offers/*/refresh": "admin",
  "GET /api/templates": "viewer",
  "GET /api/templates/merge-tags": "viewer",
  "GET /api/templates/assets": "viewer",
  "POST /api/templates/assets": "operator",
  "PATCH /api/templates/assets/*": "operator",
  "DELETE /api/templates/assets/*": "operator",
  "POST /api/templates": "operator",
  "POST /api/templates/preview": "operator",
  "GET /api/templates/test-recipients": "operator",
  "GET /api/templates/*": "viewer",
  "PATCH /api/templates/*": "operator",
  "POST /api/templates/*/versions": "operator",
  "POST /api/templates/*/publish": "operator",
  "POST /api/templates/*/test-send": "operator",
  "GET /api/senders": "viewer",
  "POST /api/senders": "admin",
  "GET /api/senders/*": "viewer",
  "PATCH /api/senders/*": "admin",
  "GET /api/email-routes": "viewer",
  "POST /api/email-routes": "admin",
  "GET /api/email-routes/*": "viewer",
  "PATCH /api/email-routes/*": "admin",
  "POST /api/email-routes/*/archive": "admin",
  "GET /api/sends": "viewer",
  "POST /api/sends": "operator",
  "POST /api/sends/test-send": "operator",
  "GET /api/sends/*": "viewer",
  "PATCH /api/sends/*": "operator",
  "DELETE /api/sends/*": "operator",
  "POST /api/sends/*/schedule": "operator",
  "POST /api/sends/*/cancel": "operator",
  "GET /api/suppressions": "viewer",
  "POST /api/suppressions": "operator",
  "POST /api/suppressions/*/remove": "admin",
  "GET /api/unsubscribe/opt-outs": "viewer",
  "GET /api/unsubscribe/settings": "viewer",
  "PATCH /api/unsubscribe/settings": "operator",
  "POST /api/unsubscribe/settings/verify-domain": "operator",
  "GET /api/recipients": "viewer",
  "GET /api/recipients/*": "viewer",
  "POST /api/recipients/import": "operator",
  "GET /api/recipients/import/latest": "viewer",
  "GET /api/seeds": "viewer",
  "POST /api/seeds/import": "operator",
  "GET /api/seeds/digital-bulldogs": "viewer",
  "GET /api/seeds/digital-bulldogs/sync": "viewer",
  "POST /api/seeds/digital-bulldogs/sync": "operator",
  "GET /api/reports/*": "viewer",
  "GET /api/dashboard": "viewer",
  "GET /api/feedback": "operator",
  "GET /api/feedback/*": "operator",
  "POST /api/feedback/*/claim": "operator",
  "POST /api/feedback/*/decide": "operator",
  "GET /api/alerts": "operator",
  "POST /api/alerts/*/ack": "operator",
  "GET /api/audit-log": "admin",
  "GET /api/audit-log/actors": "admin",
}

export const STAFF_PAGE_MIN_ROLE: Readonly<Record<string, AppRole>> = {
  "/admin/users": "admin",
  "/admin/audit-log": "admin",
  "/admin/queues": "admin",
  "/offers": "operator",
  "/offers/new": "admin",
  "/domains/new": "admin",
  "/templates/new": "operator",
  "/senders/new": "admin",
  "/senders/*": "admin",
  "/sends/new": "operator",
  "/sends/*/edit": "operator",
  "/dashboard": "viewer",
  "/reports": "viewer",
  "/sends": "viewer",
  "/templates": "viewer",
  "/email-routes": "viewer",
  "/recipients": "viewer",
  "/suppression": "viewer",
  "/unsubscribe": "viewer",
  "/domains": "viewer",
  "/senders": "viewer",
  "/feedback": "operator",
  "/feedback/*": "operator",
  "/fbl": "operator",
  "/fbl/*": "operator",
  "/alerts": "operator",
  "/settings/security": "viewer",
}

function normalizePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1)
  }
  return pathname
}

function patternMatches(patternPath: string, pathname: string): boolean {
  const patternParts = patternPath.split("/").filter(Boolean)
  const pathParts = pathname.split("/").filter(Boolean)
  if (patternParts.length !== pathParts.length) {
    return false
  }
  return patternParts.every(
    (part, index) => part === "*" || part === pathParts[index]
  )
}

export function minRoleForStaffApi(
  method: string,
  pathname: string
): AppRole | null {
  const normalizedMethod = method.toUpperCase()
  const path = normalizePath(pathname)

  for (const [key, role] of Object.entries(STAFF_API_MIN_ROLE)) {
    const space = key.indexOf(" ")
    if (space <= 0) {
      continue
    }
    const keyMethod = key.slice(0, space)
    const keyPath = key.slice(space + 1)
    if (keyMethod !== normalizedMethod) {
      continue
    }
    if (patternMatches(keyPath, path)) {
      return role
    }
  }

  return null
}

export function minRoleForStaffPage(pathname: string): AppRole | null {
  const path = normalizePath(pathname)

  for (const [pattern, role] of Object.entries(STAFF_PAGE_MIN_ROLE)) {
    if (patternMatches(pattern, path) || pattern === path) {
      return role
    }
  }

  return null
}

export type StaffAccessOutcome = "allow" | "unauthorized" | "forbidden"

export function staffAccessOutcome(
  principal: AppRole | null,
  minimum: AppRole | null
): StaffAccessOutcome {
  if (!principal) {
    return "unauthorized"
  }
  if (!minimum) {
    return "forbidden"
  }
  return ROLE_RANK[principal] >= ROLE_RANK[minimum] ? "allow" : "forbidden"
}

export function isWriteMethod(method: string): boolean {
  const normalized = method.toUpperCase()
  return (
    normalized === "POST" ||
    normalized === "PUT" ||
    normalized === "PATCH" ||
    normalized === "DELETE"
  )
}
