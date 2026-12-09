import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { loadServerEnv, verifyUnsubscribeToken } from "@workspace/shared"

import { AuthCard } from "@/components/auth/auth-card"
import {
  loadOfferUnsubscribeContext,
  loadUnsubscribeContext,
} from "@/features/unsubscribe/load-unsubscribe-context"
import { unsubscribeExpiredMessage } from "@/features/unsubscribe/unsubscribe-copy"
import { UnsubscribeForm } from "@/features/unsubscribe/unsubscribe-form"
import { getPublicUnsubscribeLogoUrl } from "@/lib/unsubscribe-admin/settings-service"

export const metadata: Metadata = {
  title: "Unsubscribe",
}

type UnsubscribePageProps = {
  params: Promise<{ token: string }>
}

export default async function UnsubscribePage({
  params,
}: UnsubscribePageProps) {
  const { token } = await params
  const env = loadServerEnv("web")
  const verification = verifyUnsubscribeToken(
    [env.UNSUBSCRIBE_TOKEN_SECRET, env.UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS],
    token
  )

  if (verification.status === "invalid") {
    notFound()
  }

  const logoUrl = await getPublicUnsubscribeLogoUrl()

  if (verification.status === "expired") {
    return (
      <div data-testid="unsubscribe-expired">
        <AuthCard
          title="Link expired"
          description={unsubscribeExpiredMessage()}
          logoUrl={logoUrl}
        >
          <p className="text-center text-sm text-fg-muted">
            You can close this page.
          </p>
        </AuthCard>
      </div>
    )
  }

  const context =
    verification.version === "v2"
      ? await loadOfferUnsubscribeContext(
          verification.recipientId,
          verification.offerId
        )
      : await loadUnsubscribeContext(verification.messageId)

  if (verification.version === "v2" && !context) {
    notFound()
  }

  return (
    <UnsubscribeForm
      token={token}
      offerName={context?.offerName ?? context?.categoryName ?? null}
      logoUrl={logoUrl}
    />
  )
}
