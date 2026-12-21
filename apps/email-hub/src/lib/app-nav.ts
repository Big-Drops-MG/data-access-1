import type { AppRole } from "@/lib/permissions"
import { ROLE_RANK } from "@/lib/permissions"

export type AppNavTab = {
  title: string
  href: string
  documentTitle: string
  minRole: AppRole
}

export type AppAdminNavItem = {
  title: string
  href: string
  documentTitle: string
  minRole: AppRole
}

export const APP_PRIMARY_TABS = [
  {
    title: "Dashboard",
    href: "/dashboard",
    documentTitle: "Dashboard",
    minRole: "viewer",
  },
  {
    title: "Reports",
    href: "/reports",
    documentTitle: "Reports",
    minRole: "viewer",
  },
  { title: "Sends", href: "/sends", documentTitle: "Sends", minRole: "viewer" },
  {
    title: "Templates",
    href: "/templates",
    documentTitle: "Templates",
    minRole: "viewer",
  },
  {
    title: "Routes",
    href: "/email-routes",
    documentTitle: "Routes",
    minRole: "viewer",
  },
  {
    title: "Senders",
    href: "/senders",
    documentTitle: "Senders",
    minRole: "viewer",
  },
  {
    title: "Domains",
    href: "/domains",
    documentTitle: "Domains",
    minRole: "viewer",
  },
  {
    title: "Recipients",
    href: "/recipients",
    documentTitle: "Recipients",
    minRole: "viewer",
  },
  {
    title: "Suppression",
    href: "/suppression",
    documentTitle: "Suppression",
    minRole: "viewer",
  },
  {
    title: "Feedback",
    href: "/feedback",
    documentTitle: "Feedback",
    minRole: "operator",
  },
  {
    title: "Alerts",
    href: "/alerts",
    documentTitle: "Alerts",
    minRole: "operator",
  },
] as const satisfies readonly AppNavTab[]

const TAB_PATH_ALIASES: Record<string, readonly string[]> = {
  "/suppression": ["/unsubscribe"],
  "/feedback": ["/complaints", "/fbl"],
}

export const APP_ADMIN_NAV_ITEMS = [
  {
    title: "Offers",
    href: "/offers",
    documentTitle: "Offers",
    minRole: "operator",
  },
  {
    title: "Audit log",
    href: "/admin/audit-log",
    documentTitle: "Audit log",
    minRole: "admin",
  },
  {
    title: "Users",
    href: "/admin/users",
    documentTitle: "Users",
    minRole: "admin",
  },
  {
    title: "Queues",
    href: "/admin/queues",
    documentTitle: "Queues",
    minRole: "admin",
  },
] as const satisfies readonly AppAdminNavItem[]

/** Alias used by page title helpers. */
export const APP_MODULE_PAGES = APP_PRIMARY_TABS

export type AppModulePage = (typeof APP_PRIMARY_TABS)[number]

export function isPathActive(pathname: string, href: string): boolean {
  if (pathname === href || pathname.startsWith(`${href}/`)) {
    return true
  }
  const aliases = TAB_PATH_ALIASES[href] ?? []
  return aliases.some(
    (alias) => pathname === alias || pathname.startsWith(`${alias}/`)
  )
}

export function isAdminSectionActive(pathname: string): boolean {
  return (
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname === "/offers" ||
    pathname.startsWith("/offers/")
  )
}

export function canSeeAdminNav(role: AppRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.operator
}

export function visibleAdminNavItems(role: AppRole): AppAdminNavItem[] {
  if (!canSeeAdminNav(role)) {
    return []
  }
  return APP_ADMIN_NAV_ITEMS.filter(
    (item) => ROLE_RANK[role] >= ROLE_RANK[item.minRole]
  )
}

export function visiblePrimaryTabs(role: AppRole): AppNavTab[] {
  return APP_PRIMARY_TABS.filter(
    (tab) => ROLE_RANK[role] >= ROLE_RANK[tab.minRole]
  )
}
