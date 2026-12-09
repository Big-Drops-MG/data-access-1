"use client"

import { cn } from "@workspace/ui/lib/utils"

export type OfferUnsubscribeMode = "optizmo" | "custom"

type OfferUnsubscribeSettingsProps = {
  mode: OfferUnsubscribeMode
  optizmoOneClick: boolean
  optizmoUrl: string | null
  hubOrigin?: string
  disabled?: boolean
  onModeChange: (mode: OfferUnsubscribeMode) => void
  onOptizmoOneClickChange: (checked: boolean) => void
}

export function OfferUnsubscribeSettings({
  mode,
  optizmoOneClick,
  optizmoUrl,
  hubOrigin = "https://hub.example.com",
  disabled = false,
  onModeChange,
  onOptizmoOneClickChange,
}: OfferUnsubscribeSettingsProps) {
  const cleanOrigin = hubOrigin.replace(/\/+$/, "")
  const trimmedOptizmo = optizmoUrl?.trim() || null

  const resolvedFooter =
    mode === "optizmo"
      ? (trimmedOptizmo ?? "Missing Optizmo unsubscribe URL (sends blocked)")
      : `${cleanOrigin}/unsubscribe/<token>`

  const resolvedHeader =
    mode === "optizmo"
      ? trimmedOptizmo
        ? `<${trimmedOptizmo}>`
        : "Missing Optizmo unsubscribe URL (sends blocked)"
      : `<${cleanOrigin}/api/u/<token>>`

  const sendsOneClickHeader = mode === "custom" || optizmoOneClick

  return (
    <fieldset
      className="space-y-4"
      data-testid="offer-unsubscribe-settings"
      disabled={disabled}
    >
      <legend className="text-sm font-medium text-fg">Unsubscribe link</legend>

      <div className="space-y-3">
        <label
          className={cn(
            "flex cursor-pointer gap-3 rounded-lg border p-4 transition-colors",
            mode === "optizmo"
              ? "border-fg bg-surface-2"
              : "border-border bg-surface hover:bg-surface-2",
            disabled && "cursor-default opacity-80"
          )}
        >
          <input
            type="radio"
            name="offer-unsubscribe-mode"
            value="optizmo"
            checked={mode === "optizmo"}
            disabled={disabled}
            data-testid="offer-unsub-mode-optizmo"
            onChange={() => onModeChange("optizmo")}
            className="mt-1"
          />
          <div className="min-w-0 flex-1 space-y-2">
            <span className="block text-sm font-medium text-fg">
              Optizmo opt-out link
            </span>
            <span className="block text-xs text-fg-muted">
              Footer and header use the Optizmo URL from Everflow.
            </span>
            <div className="rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs break-all text-fg-muted">
              {trimmedOptizmo ??
                "No Optizmo unsubscribe URL synced from Everflow"}
            </div>
            {mode === "optizmo" ? (
              <label className="mt-2 flex items-start gap-2.5 pt-1 text-sm text-fg">
                <input
                  type="checkbox"
                  checked={optizmoOneClick}
                  disabled={disabled}
                  data-testid="offer-optizmo-one-click"
                  onChange={(event) =>
                    onOptizmoOneClickChange(event.target.checked)
                  }
                  className="mt-0.5"
                />
                <span>
                  <span className="block text-xs font-medium text-fg">
                    Optizmo link accepts one-click POST
                  </span>
                  <span className="block text-xs text-fg-muted">
                    Turn on only after Optizmo confirms.
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        </label>

        <label
          className={cn(
            "flex cursor-pointer gap-3 rounded-lg border p-4 transition-colors",
            mode === "custom"
              ? "border-fg bg-surface-2"
              : "border-border bg-surface hover:bg-surface-2",
            disabled && "cursor-default opacity-80"
          )}
        >
          <input
            type="radio"
            name="offer-unsubscribe-mode"
            value="custom"
            checked={mode === "custom"}
            disabled={disabled}
            data-testid="offer-unsub-mode-custom"
            onChange={() => onModeChange("custom")}
            className="mt-1"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <span className="block text-sm font-medium text-fg">
              Email Hub opt-out link
            </span>
            <span className="block text-xs text-fg-muted">
              The footer opens a Hub page and the mail app&apos;s Unsubscribe
              button works in one click.
            </span>
          </div>
        </label>
      </div>

      <dl
        className="space-y-2 rounded-lg border border-border bg-surface-2/60 p-3 text-xs"
        data-testid="offer-unsub-preview"
      >
        <div>
          <dt className="font-medium text-fg-muted">Footer link</dt>
          <dd className="mt-0.5 font-mono break-all text-fg">
            {resolvedFooter}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-fg-muted">List-Unsubscribe header</dt>
          <dd className="mt-0.5 font-mono break-all text-fg">
            {resolvedHeader}
          </dd>
        </div>
        {sendsOneClickHeader ? (
          <div>
            <dt className="font-medium text-fg-muted">
              List-Unsubscribe-Post header
            </dt>
            <dd className="mt-0.5 font-mono text-fg">
              List-Unsubscribe=One-Click
            </dd>
          </div>
        ) : null}
      </dl>
    </fieldset>
  )
}
