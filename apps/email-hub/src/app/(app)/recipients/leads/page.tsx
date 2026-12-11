import type { Metadata } from "next"
import { Suspense } from "react"

import { RecipientsPage } from "@/features/recipients/recipients-page"
import { getSession } from "@/lib/auth"
import { hasAtLeastRole } from "@/lib/permissions"

export const metadata: Metadata = {
  title: "Leads",
}

export default async function Page() {
  const session = await getSession()
  const canImport = hasAtLeastRole(session, "operator")

  return (
    <Suspense
      fallback={
        <div
          className="h-40 animate-pulse rounded-md bg-surface-2"
          data-testid="recipients-list-loading"
          aria-hidden
        />
      }
    >
      <RecipientsPage canImport={canImport} activeTab="leads" />
    </Suspense>
  )
}
