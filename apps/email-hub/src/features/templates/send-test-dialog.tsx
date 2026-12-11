"use client"

import { useQuery } from "@tanstack/react-query"
import { CheckIcon } from "lucide-react"
import { useMemo, useState } from "react"

import {
  fetchTemplateTestRecipients,
  type EmailType,
} from "@/features/templates/api"
import { TestEmailChipField } from "@/features/templates/test-email-chip-field"
import {
  flushEmailDraft,
  mergeRecipientEmails,
} from "@/features/templates/test-email-chips"
import {
  templatesFieldControlClass,
  templatesOutlineControl,
  templatesPrimaryControl,
} from "@/features/templates/templates-ui"
import { listQueryOptions } from "@/lib/query-options"
import { cn } from "@workspace/ui/lib/utils"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog"

type SendMode = "email" | "me"

type SendTestDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  disabled: boolean
  offerId?: string | null
  emailType?: EmailType | null
  operatorEmail?: string | null
  emailError?: string | null
  onClearError: () => void
  onSend: (target: { toSelf: true } | { emails: string[] }) => void
}

function SelectionBox({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input text-primary-foreground",
        selected && "border-primary bg-primary"
      )}
    >
      {selected ? <CheckIcon className="size-3.5" /> : null}
    </span>
  )
}

function SendTestForm({
  pending,
  disabled,
  offerId,
  emailType,
  operatorEmail,
  emailError,
  onClearError,
  onSend,
  onClose,
}: Omit<SendTestDialogProps, "open" | "onOpenChange"> & {
  onClose: () => void
}) {
  const [mode, setMode] = useState<SendMode>("email")
  const [emails, setEmails] = useState<string[]>([])
  const [draft, setDraft] = useState("")
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [localError, setLocalError] = useState<string | null>(null)
  const recipientFilters = {
    email_type: emailType,
    offer_id: offerId ?? null,
  }
  const recipientsQuery = useQuery({
    ...listQueryOptions(
      "template-test-recipients",
      () =>
        fetchTemplateTestRecipients({
          email_type: emailType!,
          offer_id: offerId,
        }),
      recipientFilters
    ),
    enabled: mode === "email" && Boolean(emailType),
  })
  const recipients = useMemo(
    () => recipientsQuery.data?.data ?? [],
    [recipientsQuery.data]
  )
  const shownError = localError ?? emailError ?? undefined
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const allSelected =
    recipients.length > 0 &&
    recipients.every((row) => selectedIdSet.has(row.id))

  function toggleRecipient(id: string) {
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id]
    )
  }

  function selectAllRecipients(checked: boolean) {
    setSelectedIds(checked ? recipients.map((row) => row.id) : [])
  }

  function switchMode(next: SendMode) {
    setMode(next)
    setLocalError(null)
    onClearError()
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mode === "me") {
      setLocalError(null)
      onSend({ toSelf: true })
      return
    }
    const typed = flushEmailDraft(emails, draft)
    if (typed.invalid) {
      setEmails(typed.chips)
      setDraft(typed.draft)
      setLocalError("Enter a valid email")
      return
    }
    const selectedEmails = recipients
      .filter((row) => selectedIdSet.has(row.id))
      .map((row) => row.email)
    const targets = mergeRecipientEmails(typed.chips, selectedEmails)
    if (targets.length === 0) {
      setLocalError("Enter an address to send the test")
      return
    }
    setEmails(typed.chips)
    setDraft("")
    setLocalError(null)
    onSend({ emails: targets })
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col"
      data-testid="template-test-send-form"
    >
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pt-6 pb-6">
        <AlertDialogHeader className="w-full place-items-start gap-1.5 text-left">
          <AlertDialogTitle className="text-lg leading-snug font-semibold tracking-tight text-fg">
            Send test
          </AlertDialogTitle>
        </AlertDialogHeader>

        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Where to send the test"
        >
          <button
            type="button"
            className={
              mode === "email"
                ? templatesPrimaryControl()
                : templatesOutlineControl()
            }
            aria-pressed={mode === "email"}
            disabled={pending}
            onClick={() => switchMode("email")}
            data-testid="template-test-mode-email"
          >
            Send test to email
          </button>
          <button
            type="button"
            className={
              mode === "me"
                ? templatesPrimaryControl()
                : templatesOutlineControl()
            }
            aria-pressed={mode === "me"}
            disabled={pending}
            onClick={() => switchMode("me")}
            data-testid="template-test-mode-me"
          >
            Send test to me
          </button>
        </div>

        <p className="text-sm leading-relaxed text-pretty text-fg-muted">
          {mode === "email"
            ? "Enter one or more addresses to send the test."
            : "An empty address sends it to your account. Click below to send a test version directly to yourself."}
        </p>

        {mode === "me" ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <input
                id="template-test-self"
                readOnly
                value={
                  operatorEmail
                    ? `Sending to: ${operatorEmail}`
                    : "Sending to your account"
                }
                className={cn(
                  templatesFieldControlClass,
                  "w-auto min-w-0 flex-1 text-fg-muted"
                )}
                data-testid="template-test-self"
              />
              <button
                type="submit"
                className={templatesPrimaryControl("h-12 shrink-0")}
                disabled={pending || disabled}
                data-testid="template-test-send-confirm"
              >
                {pending ? "Sending…" : "Send test to me"}
              </button>
            </div>
            {shownError ? (
              <p role="alert" className="text-caption text-destructive">
                {shownError}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-start gap-2">
              <TestEmailChipField
                emails={emails}
                draft={draft}
                disabled={pending}
                invalid={Boolean(shownError)}
                describedBy={
                  shownError ? "template-test-email-error" : undefined
                }
                onChange={({
                  emails: nextEmails,
                  draft: nextDraft,
                  invalid,
                }) => {
                  setEmails(nextEmails)
                  setDraft(nextDraft)
                  if (invalid) setLocalError("Enter a valid email")
                  else if (localError) setLocalError(null)
                  if (emailError) onClearError()
                }}
              />
              <button
                type="submit"
                className={templatesPrimaryControl("h-12 shrink-0")}
                disabled={pending || disabled}
                data-testid="template-test-send-confirm"
              >
                {pending ? "Sending…" : "Send test"}
              </button>
            </div>
            {shownError ? (
              <p
                id="template-test-email-error"
                role="alert"
                className="text-caption text-destructive"
              >
                {shownError}
              </p>
            ) : null}
          </div>
        )}

        {mode === "email" ? (
          <section aria-labelledby="template-test-recipients-heading">
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <h2
                id="template-test-recipients-heading"
                className="text-sm font-medium text-fg"
              >
                Email recipients
              </h2>
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-2 text-sm text-fg disabled:cursor-not-allowed disabled:opacity-50"
                aria-pressed={allSelected}
                disabled={pending || recipients.length === 0}
                onClick={() => selectAllRecipients(!allSelected)}
                data-testid="template-test-select-all"
              >
                <SelectionBox selected={allSelected} />
                Select all
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto rounded-xl border border-border bg-surface">
              {recipientsQuery.isPending ? (
                <p className="px-3.5 py-3 text-sm text-fg-muted">
                  Loading recipients…
                </p>
              ) : recipientsQuery.isError ? (
                <p className="px-3.5 py-3 text-sm text-fg-muted">
                  Could not load recipients.
                </p>
              ) : recipients.length === 0 ? (
                <p className="px-3.5 py-3 text-sm text-fg-muted">
                  Sent addresses for this offer and email type show here.
                </p>
              ) : (
                <ul>
                  {recipients.map((row) => {
                    const checked = selectedIdSet.has(row.id)
                    return (
                      <li
                        key={row.id}
                        className="border-b border-border last:border-b-0"
                      >
                        <button
                          type="button"
                          className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left text-sm text-fg hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-pressed={checked}
                          disabled={pending}
                          onClick={() => toggleRecipient(row.id)}
                          data-testid={`template-test-recipient-${row.id}`}
                        >
                          <SelectionBox selected={checked} />
                          <span className="min-w-0 truncate">{row.email}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </section>
        ) : null}
      </div>

      <AlertDialogFooter className="m-0 shrink-0 gap-2 rounded-none border-t border-border bg-surface-2 px-6 py-4 group-data-[size=default]/alert-dialog-content:flex sm:justify-end">
        <button
          type="button"
          className={templatesOutlineControl()}
          onClick={onClose}
          disabled={pending}
          data-testid="template-test-send-cancel"
        >
          Cancel
        </button>
      </AlertDialogFooter>
    </form>
  )
}

export function SendTestDialog({
  open,
  onOpenChange,
  pending,
  disabled,
  offerId,
  emailType,
  operatorEmail,
  emailError,
  onClearError,
  onSend,
}: SendTestDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        className="flex max-h-[min(44rem,calc(100dvh-2rem))] w-full max-w-[40rem] min-w-0 flex-col gap-0 overflow-hidden p-0 data-[size=default]:max-w-[40rem] sm:max-w-[40rem] data-[size=default]:sm:max-w-[40rem]"
        size="default"
      >
        {open ? (
          <SendTestForm
            pending={pending}
            disabled={disabled}
            offerId={offerId}
            emailType={emailType}
            operatorEmail={operatorEmail}
            emailError={emailError}
            onClearError={onClearError}
            onSend={onSend}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}
