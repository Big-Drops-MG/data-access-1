"use client"

import { X } from "lucide-react"
import { useEffect, useRef } from "react"

import {
  consumeEmailDraft,
  mergeRecipientEmails,
  normalizeRecipientEmail,
} from "@/features/templates/test-email-chips"
import { cn } from "@workspace/ui/lib/utils"

type EmailChipChange = {
  emails: string[]
  draft: string
  invalid: boolean
}

type TestEmailChipFieldProps = {
  emails: string[]
  draft: string
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
  onChange: (next: EmailChipChange) => void
}

export function TestEmailChipField({
  emails,
  draft,
  disabled = false,
  invalid = false,
  describedBy,
  onChange,
}: TestEmailChipFieldProps) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const node = scrollerRef.current
    if (!node) return
    node.scrollTop = node.scrollHeight
  }, [emails.length])

  function publish(raw: string) {
    const result = consumeEmailDraft(raw)
    onChange({
      emails:
        result.chips.length > 0
          ? mergeRecipientEmails(emails, result.chips)
          : emails,
      draft: result.draft,
      invalid: result.invalid,
    })
  }

  function removeEmail(email: string) {
    onChange({
      emails: emails.filter((value) => value !== email),
      draft,
      invalid: false,
    })
    inputRef.current?.focus()
  }

  return (
    <div
      ref={scrollerRef}
      className={cn(
        "flex max-h-32 min-h-12 min-w-0 flex-1 cursor-text flex-wrap content-start items-center gap-1.5 overflow-y-auto rounded-lg border border-border-strong bg-surface px-2 py-1.5 text-fg outline-none focus-within:shadow-[0_0_0_3px_var(--ring)] aria-[invalid=true]:border-destructive",
        disabled && "opacity-50"
      )}
      aria-invalid={invalid || undefined}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        inputRef.current?.focus()
      }}
    >
      <ul className="contents" aria-label="Test email addresses">
        {emails.map((email) => (
          <li
            key={email}
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-black bg-surface py-1 pr-1 pl-2.5 text-[15px] leading-tight text-fg"
            data-testid="template-test-email-chip"
          >
            <span className="min-w-0 break-all">{email}</span>
            <button
              type="button"
              className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-fg hover:bg-black/10 disabled:cursor-not-allowed"
              aria-label={`Remove ${email}`}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => removeEmail(email)}
            >
              <X className="size-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <input
        ref={inputRef}
        id="template-test-email"
        type="text"
        inputMode="email"
        value={draft}
        onChange={(event) => publish(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Backspace" &&
            draft.length === 0 &&
            emails.length > 0
          ) {
            event.preventDefault()
            const last = emails[emails.length - 1]
            if (last) removeEmail(last)
            return
          }
          if (event.key === "Enter" && draft.trim()) {
            event.preventDefault()
            publish(`${draft.trim()},`)
          }
        }}
        onBlur={() => {
          if (disabled || !draft.trim()) return
          if (!normalizeRecipientEmail(draft)) return
          publish(`${draft.trim()},`)
        }}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label="Email addresses"
        placeholder={emails.length === 0 ? "name@example.com" : "Add another"}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled}
        className="h-8 min-w-32 flex-1 bg-transparent px-1.5 text-[15px] leading-none text-fg outline-none placeholder:text-fg-muted disabled:cursor-not-allowed"
        data-testid="template-test-email"
      />
    </div>
  )
}
