import type { Metadata } from "next"

import { ForbiddenPage } from "@/components/app/full-page-message"
import { FeedbackDetailPage } from "@/features/feedback/feedback-detail-page"
import { requireRoleForPage } from "@/lib/auth/require-role"

export const metadata: Metadata = {
  title: "Feedback",
}

type PageProps = {
  params: Promise<{ id: string }>
}

export default async function Page({ params }: PageProps) {
  const { id } = await params
  const access = await requireRoleForPage("operator", {
    nextPath: `/feedback/${id}`,
  })
  if ("forbidden" in access) {
    return <ForbiddenPage />
  }

  return (
    <FeedbackDetailPage
      feedbackId={id}
      currentUserId={access.user.id}
      canWrite
      backHref="/feedback"
      backLabel="Feedback"
    />
  )
}
