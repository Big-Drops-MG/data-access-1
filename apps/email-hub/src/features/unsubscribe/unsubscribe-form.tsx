"use client"

import { useState, useTransition } from "react"

import { AuthCard } from "@/components/auth/auth-card"
import { unsubscribeExpiredMessage } from "@/features/unsubscribe/unsubscribe-copy"

type UnsubscribeFormProps = {
  token: string
  offerName?: string | null
  categoryName?: string | null
  logoUrl?: string | null
}

type ViewState = "confirm" | "done" | "error"

export function UnsubscribeForm({
  token,
  offerName = null,
  categoryName = null,
  logoUrl = null,
}: UnsubscribeFormProps) {
  const displayName = offerName?.trim() || categoryName?.trim() || "this offer"
  const [view, setView] = useState<ViewState>("confirm")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  async function submit() {
    setErrorMessage(null)
    startTransition(async () => {
      try {
        const response = await fetch(`/api/u/${encodeURIComponent(token)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        })
        if (response.status === 410) {
          setView("error")
          setErrorMessage(unsubscribeExpiredMessage())
          return
        }
        if (response.status === 404) {
          setView("error")
          setErrorMessage("This unsubscribe link is not valid.")
          return
        }
        if (response.status === 429) {
          setView("error")
          setErrorMessage("Too many requests. Please try again shortly.")
          return
        }
        if (!response.ok) {
          setView("error")
          setErrorMessage("Could not update preferences. Please try again.")
          return
        }
        setView("done")
      } catch {
        setView("error")
        setErrorMessage("Could not update preferences. Please try again.")
      }
    })
  }

  if (view === "done") {
    return (
      <div data-testid="unsubscribe-done">
        <AuthCard
          title="You're unsubscribed"
          description={`You will no longer receive engagement or feedback emails for ${displayName}.`}
          logoUrl={logoUrl}
        >
          <p
            className="text-center text-sm text-fg-muted"
            data-testid="unsubscribe-done-detail"
          >
            You can close this page.
          </p>
        </AuthCard>
      </div>
    )
  }

  if (view === "error") {
    return (
      <AuthCard
        title="Unsubscribe"
        description={errorMessage ?? "Something went wrong."}
        logoUrl={logoUrl}
      >
        <button
          type="button"
          className={primaryButtonClass()}
          data-testid="unsubscribe-retry"
          onClick={() => {
            setView("confirm")
            setErrorMessage(null)
          }}
        >
          Try again
        </button>
      </AuthCard>
    )
  }

  return (
    <div data-testid="unsubscribe-confirm">
      <AuthCard
        title={`Unsubscribe from ${displayName}`}
        description={`Stop receiving future engagement and feedback emails for ${displayName}.`}
        logoUrl={logoUrl}
      >
        <button
          type="button"
          className={primaryButtonClass()}
          data-testid="unsubscribe-confirm-submit"
          disabled={pending}
          onClick={() => void submit()}
        >
          {pending ? "Unsubscribing..." : "Unsubscribe"}
        </button>
      </AuthCard>
    </div>
  )
}

function primaryButtonClass(): string {
  return "inline-flex h-10 w-full items-center justify-center rounded-md border border-fg bg-fg px-4 text-[13px] font-medium text-bg transition-colors hover:bg-fg/90 disabled:pointer-events-none disabled:opacity-40"
}
