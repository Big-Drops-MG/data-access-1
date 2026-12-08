import type { Metadata } from "next"
import { Suspense } from "react"

import { ForbiddenPage } from "@/components/app/full-page-message"
import { FeedbackPage } from "@/features/feedback/feedback-page"
import { requireRoleForPage } from "@/lib/auth/require-role"

export const metadata: Metadata = {
  title: "Complaints",
}

export default async function Page() {
  const access = await requireRoleForPage("operator", {
    nextPath: "/feedback/complaints",
  })
  if ("forbidden" in access) {
    return <ForbiddenPage />
  }

  return (
    <Suspense
      fallback={
        <div
          className="h-40 animate-pulse rounded-md bg-surface-2"
          data-testid="feedback-list-loading"
          aria-hidden
        />
      }
    >
      <FeedbackPage currentUserId={access.user.id} />
    </Suspense>
  )
}
