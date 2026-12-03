import type { Metadata } from "next"
import { Suspense } from "react"

import { ForbiddenPage } from "@/components/app/full-page-message"
import { AlertsPage } from "@/features/alerts/alerts-page"
import { requireRoleForPage } from "@/lib/auth/require-role"

export const metadata: Metadata = {
  title: "Alerts",
}

export default async function Page() {
  const access = await requireRoleForPage("operator", {
    nextPath: "/alerts",
  })
  if ("forbidden" in access) {
    return <ForbiddenPage />
  }

  return (
    <Suspense
      fallback={
        <div
          className="h-40 animate-pulse rounded-md bg-surface-2"
          data-testid="alerts-list-loading"
          aria-hidden
        />
      }
    >
      <AlertsPage canAck currentUserId={access.user.id} />
    </Suspense>
  )
}
