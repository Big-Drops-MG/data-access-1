"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import {
  CheckIcon,
  InfoIcon,
  PlusIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import Link from "next/link"
import { useMemo, useRef, useState } from "react"
import { useFieldArray, type Path, type PathValue } from "react-hook-form"
import { toast } from "sonner"

import { appCardHeaderClass } from "@/components/app/card-styles"
import { ConfirmDialog } from "@/components/app/confirm-dialog"
import { EtDateTime } from "@/components/app/et-datetime"
import { EtDateTimePicker } from "@/components/app/et-datetime-picker"
import { FormField } from "@/components/app/form-field"
import { useOfferSelection } from "@/components/app/offer-provider"
import { useMutationDisabledProps } from "@/components/app/online-status"
import {
  createSend,
  isSendLockedConflict,
  scheduleSend,
  testSendFromForm,
  updateSend,
  type OfferOption,
  type SenderRow,
  type SendListItem,
  type TemplateRow,
} from "@/features/sends/api"
import {
  SEND_TEST_RECIPIENT_EMAILS,
  type SendTestRecipientEmail,
} from "@/features/sends/send-test-recipients"
import {
  ALL_OFFERS_VALUE,
  AUDIENCE_SCOPE_OPTIONS,
  UNSUBSCRIBE_MODE_OPTIONS,
  VOLUME_MODE_OPTIONS,
  buildOfferOptions,
  buildSenderOptions,
  buildTemplateOptions,
  formatVolumeLabel,
  isScheduleLeadValid,
  parseCustomHeadersJson,
  sendFormDefaults,
  sendFormSchema,
  toSendPayload,
  type SelectOption,
  type SendFormValues,
} from "@/features/sends/send-form-model"
import {
  sendsFieldControlClass,
  sendsFieldStackClass,
  sendsOutlineControl,
  sendsPrimaryControl,
  sendsSectionClass,
  sendsSelectContentClass,
  sendsSelectItemClass,
  sendsSelectTriggerClass,
} from "@/features/sends/sends-ui"
import { isApiError } from "@/lib/api-client"
import { applyServerErrors, useAppForm } from "@/lib/form"
import { detailQueryKey, listQueryKey } from "@/lib/query-keys"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { cn } from "@workspace/ui/lib/utils"

const headingClass = appCardHeaderClass

type SendDeliveryMode = "live" | "test"

const segmentOptionClass = (checked: boolean, disabled: boolean) =>
  cn(
    "inline-flex cursor-pointer items-center justify-center rounded-md px-3 text-[13px] font-medium transition-colors",
    checked
      ? "bg-fg text-bg shadow-sm"
      : "text-fg-muted hover:bg-surface/80 hover:text-fg",
    disabled && "pointer-events-none"
  )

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

type SendFormProps = {
  mode: "create" | "edit"
  initial?: SendListItem
  templates: TemplateRow[]
  senders: SenderRow[]
  offers: OfferOption[]
  onSaved: (send: SendListItem) => void
  onLocked?: () => void
  className?: string
}

type SubmitInput = {
  values: SendFormValues
  schedule: boolean
}

type SubmitResult = {
  send: SendListItem
  scheduleError: unknown
}

type OptionSelectProps = {
  id: string
  value: string
  options: SelectOption[]
  placeholder: string
  disabled: boolean
  invalid: boolean
  testId: string
  onChange: (value: string) => void
}

function OptionSelect({
  id,
  value,
  options,
  placeholder,
  disabled,
  invalid,
  testId,
  onChange,
}: OptionSelectProps) {
  return (
    <Select
      value={value || undefined}
      items={options}
      disabled={disabled}
      onValueChange={(next) => {
        if (next != null) {
          onChange(next)
        }
      }}
    >
      <SelectTrigger
        id={id}
        size="default"
        aria-invalid={invalid}
        data-testid={testId}
        className={sendsSelectTriggerClass}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent
        align="start"
        side="bottom"
        sideOffset={8}
        alignItemWithTrigger
        className={sendsSelectContentClass}
      >
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            className={sendsSelectItemClass}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

type VolumeFieldProps = {
  id: string
  label: string
  mode: SendFormValues["volume_mode"]
  value: number
  error?: string
  disabled: boolean
  descriptionId: string
  description: string
  modeGroupName: string
  testIdPrefix: string
  onModeChange: (mode: SendFormValues["volume_mode"]) => void
  onValueChange: (value: number) => void
}

function VolumeField({
  id,
  label,
  mode,
  value,
  error,
  disabled,
  descriptionId,
  description,
  modeGroupName,
  testIdPrefix,
  onModeChange,
  onValueChange,
}: VolumeFieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="block text-sm font-medium text-fg">
        {label}
      </label>
      <div className="flex items-stretch gap-2">
        <input
          id={id}
          type="number"
          min={1}
          max={mode === "percent" ? 100 : undefined}
          step={1}
          inputMode="numeric"
          className={cn(
            sendsFieldControlClass,
            "min-w-0 flex-1 tabular-nums",
            disabled && "opacity-50"
          )}
          value={Number.isFinite(value) ? value : ""}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={descriptionId}
          data-testid={`${testIdPrefix}-value`}
          onChange={(event) => {
            const next = event.target.value
            if (next === "") {
              onValueChange(Number.NaN)
              return
            }
            onValueChange(Number(next))
          }}
        />
        <div
          className={cn(
            "grid shrink-0 grid-cols-2 gap-1 self-stretch rounded-lg border border-border-strong bg-surface-2/40 p-1",
            disabled && "opacity-50"
          )}
          role="radiogroup"
          aria-label={`${label} unit`}
          data-testid={`${testIdPrefix}-mode`}
        >
          {VOLUME_MODE_OPTIONS.map((option) => {
            const checked = mode === option.value
            return (
              <label
                key={option.value}
                className={cn(
                  segmentOptionClass(checked, disabled),
                  "min-w-[3.25rem]"
                )}
              >
                <input
                  type="radio"
                  name={modeGroupName}
                  value={option.value}
                  className="sr-only"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onModeChange(option.value)}
                  data-testid={`${testIdPrefix}-mode-${option.value}`}
                />
                {option.label}
              </label>
            )
          })}
        </div>
      </div>
      {error ? (
        <p
          className="text-caption text-destructive"
          role="alert"
          data-testid={`${testIdPrefix}-value-error`}
        >
          {error}
        </p>
      ) : null}
      <p id={descriptionId} className="text-caption text-fg-muted">
        {description}
      </p>
    </div>
  )
}

export function SendForm({
  mode,
  initial,
  templates,
  senders,
  offers,
  onSaved,
  onLocked,
  className,
}: SendFormProps) {
  const queryClient = useQueryClient()
  const mutationDisabled = useMutationDisabledProps()
  const { selectedOfferId } = useOfferSelection()
  const [scheduleValues, setScheduleValues] = useState<SendFormValues | null>(
    null
  )
  const [deliveryMode, setDeliveryMode] = useState<SendDeliveryMode>("live")
  const [selectedTestEmails, setSelectedTestEmails] = useState<
    SendTestRecipientEmail[]
  >([...SEND_TEST_RECIPIENT_EMAILS])

  const templateOptions = buildTemplateOptions(templates, initial)
  const selectedTestEmailSet = useMemo(
    () => new Set(selectedTestEmails),
    [selectedTestEmails]
  )
  const allTestEmailsSelected =
    selectedTestEmails.length === SEND_TEST_RECIPIENT_EMAILS.length
  const senderOptions = buildSenderOptions(senders, initial)
  const offerOptions = buildOfferOptions(offers, initial)

  const form = useAppForm(sendFormSchema, {
    defaultValues: sendFormDefaults(initial, new Date(), {
      defaultOfferId: selectedOfferId,
    }),
  })

  const customHeaders = useFieldArray({
    control: form.control,
    name: "custom_headers",
  })
  const headersFileInputRef = useRef<HTMLInputElement | null>(null)

  async function handleHeadersJsonUpload(file: File | undefined) {
    if (!file) {
      return
    }
    const text = await file.text()
    const result = parseCustomHeadersJson(text)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    const existing = form
      .getValues("custom_headers")
      .filter((h) => h.name.trim() !== "" || h.value.trim() !== "")
    const merged = [...existing]
    for (const incoming of result.headers) {
      const idx = merged.findIndex(
        (h) => h.name.trim().toLowerCase() === incoming.name.toLowerCase()
      )
      if (idx >= 0) {
        merged[idx] = incoming
      } else {
        merged.push(incoming)
      }
    }
    customHeaders.replace(merged)
    void form.trigger("custom_headers")
    toast.success(
      `Loaded ${result.headers.length} header${result.headers.length === 1 ? "" : "s"} from JSON.`
    )
  }

  const watched = form.watch()
  const selectedTemplate = templateOptions.find(
    (option) => option.versionId === watched.template_version_id
  )
  const selectedSender = senderOptions.find(
    (option) => option.value === watched.sender_id
  )
  const selectedOffer = offerOptions.find(
    (option) => option.value === watched.offer_id
  )
  const selectedOfferRecord = offers.find(
    (offerItem) => offerItem.id === watched.offer_id
  )
  const hubOrigin =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://hub.example.com"
  const resolvedListUnsubscribe =
    watched.unsubscribe_mode === "optizmo"
      ? selectedOfferRecord
        ? selectedOfferRecord.unsubscribe_url?.trim()
          ? `<${selectedOfferRecord.unsubscribe_url.trim()}>`
          : "Missing Optizmo unsubscribe URL (send will be blocked)"
        : "Select an offer to preview its Optizmo unsubscribe URL"
      : `<${hubOrigin}/api/u/{token}>`
  const resolvedUnsubscribeDescription =
    watched.unsubscribe_mode === "optizmo"
      ? "Optizmo opt-out URL from Everflow for the selected offer."
      : "Landing-page base URL (signed ?token= is appended) for the footer link. List-Unsubscribe stays on Email Hub /api/u/{token}. Leave blank for Hub /unsubscribe/{token}."

  const submit = useMutation({
    mutationFn: async ({
      values,
      schedule,
    }: SubmitInput): Promise<SubmitResult> => {
      const payload = toSendPayload(values)
      const saved =
        mode === "create" || !initial
          ? await createSend(payload)
          : await updateSend(initial.id, {
              ...payload,
              version: initial.version,
            })
      if (!schedule) {
        return { send: saved, scheduleError: null }
      }
      try {
        const scheduled = await scheduleSend(saved.id, saved.version)
        return { send: scheduled, scheduleError: null }
      } catch (error) {
        return { send: saved, scheduleError: error }
      }
    },
    meta: {
      skipConflictDialog: true,
      conflictInvalidateKeys: [listQueryKey("sends")],
    },
    onSuccess: async ({ send, scheduleError }, variables) => {
      await queryClient.invalidateQueries({ queryKey: listQueryKey("sends") })
      await queryClient.invalidateQueries({
        queryKey: detailQueryKey("sends", send.id),
      })
      if (scheduleError) {
        toast.error(
          `Draft saved, but it could not be scheduled: ${
            isApiError(scheduleError)
              ? (scheduleError.details[0]?.message ?? scheduleError.message)
              : "unexpected error"
          }`
        )
        onSaved(send)
        return
      }
      toast.success(variables.schedule ? "Send scheduled" : "Draft saved")
      onSaved(send)
    },
  })

  const testSend = useMutation({
    mutationFn: async () => {
      const values = form.getValues()
      const offerId =
        values.offer_id === ALL_OFFERS_VALUE ? null : values.offer_id
      const customUnsub = values.custom_unsubscribe_url.trim()
      return testSendFromForm({
        template_version_id: values.template_version_id,
        offer_id: offerId,
        emails: selectedTestEmails,
        sender_id: values.sender_id || null,
        unsubscribe_mode: values.unsubscribe_mode,
        ...(customUnsub ? { custom_unsubscribe_url: customUnsub } : {}),
      })
    },
    onSuccess: (result) => {
      toast.success(
        result.results.length === 1
          ? "Test email queued"
          : `Test emails queued (${result.results.length})`
      )
    },
    onError: (error) => {
      toast.error(
        isApiError(error)
          ? (error.details[0]?.message ?? error.message)
          : error instanceof Error
            ? error.message
            : "Could not send test email"
      )
    },
  })

  function handleError(error: unknown) {
    if (isSendLockedConflict(error)) {
      onLocked?.()
      return
    }
    if (isApiError(error) && error.status === 409) {
      if (initial) {
        void queryClient.invalidateQueries({
          queryKey: detailQueryKey("sends", initial.id),
        })
      }
      toast.error(
        "This send was changed by someone else. Reload the page and try again."
      )
      return
    }
    const { fieldMapped, unmapped } = applyServerErrors(
      error,
      form.setError,
      form.getValues()
    )
    if (!fieldMapped || unmapped.length > 0) {
      toast.error(
        unmapped[0]?.message ??
          (error instanceof Error ? error.message : "Could not save send")
      )
    }
  }

  const pending = submit.isPending || testSend.isPending
  const controlsDisabled = pending || mutationDisabled.disabled

  function setField<K extends Path<SendFormValues>>(
    key: K,
    value: PathValue<SendFormValues, K>
  ) {
    form.setValue(key, value, {
      shouldDirty: true,
      shouldValidate: true,
      shouldTouch: true,
    })
  }

  function toggleTestEmail(email: SendTestRecipientEmail) {
    setSelectedTestEmails((current) =>
      current.includes(email)
        ? current.filter((entry) => entry !== email)
        : [...current, email]
    )
  }

  function toggleAllTestEmails() {
    setSelectedTestEmails(
      allTestEmailsSelected ? [] : [...SEND_TEST_RECIPIENT_EMAILS]
    )
  }

  const saveDraft = form.handleSubmit((values) => {
    if (mutationDisabled.disabled) {
      return
    }
    submit.mutate({ values, schedule: false }, { onError: handleError })
  })

  const requestSchedule = form.handleSubmit((values) => {
    if (mutationDisabled.disabled) {
      return
    }
    if (!isScheduleLeadValid(values.scheduled_for)) {
      form.setError("scheduled_for", {
        type: "manual",
        message: "Schedule at least 5 minutes from now.",
      })
      return
    }
    setScheduleValues(values)
  })

  function requestTestSend() {
    if (mutationDisabled.disabled) {
      return
    }
    if (selectedTestEmails.length === 0) {
      toast.error("Select at least one test recipient")
      return
    }
    const templateVersionId = form.getValues("template_version_id")
    if (!templateVersionId) {
      form.setError("template_version_id", {
        type: "manual",
        message: "Select a published template",
      })
      toast.error("Select a published template")
      return
    }
    // Only template + recipients are required — do not block on send name/schedule.
    testSend.mutate()
  }

  const scheduledError = form.formState.errors.scheduled_for?.message

  return (
    <div
      className={cn(
        "grid items-start gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(20rem,0.85fr)] lg:gap-10",
        className
      )}
    >
      <form
        className="space-y-8"
        data-testid="sends-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void saveDraft()
        }}
      >
        <section
          className={sendsSectionClass}
          aria-labelledby="send-details-heading"
        >
          <h2 id="send-details-heading" className={headingClass}>
            Details
          </h2>
          <div className="space-y-2">
            <p
              id="send-delivery-mode-label"
              className="text-[13px] font-medium text-fg"
            >
              Delivery mode
            </p>
            <div
              className="inline-flex h-10 rounded-lg border border-border bg-surface-2 p-1"
              role="radiogroup"
              aria-labelledby="send-delivery-mode-label"
              data-testid="send-delivery-mode"
            >
              {(
                [
                  { value: "live", label: "Live" },
                  { value: "test", label: "Test" },
                ] as const
              ).map((option) => {
                const checked = deliveryMode === option.value
                return (
                  <label
                    key={option.value}
                    className={cn(
                      segmentOptionClass(checked, controlsDisabled),
                      "h-8 min-w-[4.5rem]"
                    )}
                  >
                    <input
                      type="radio"
                      name="send-delivery-mode"
                      value={option.value}
                      checked={checked}
                      disabled={controlsDisabled}
                      className="sr-only"
                      data-testid={`send-delivery-mode-${option.value}`}
                      onChange={() => setDeliveryMode(option.value)}
                    />
                    <span>{option.label}</span>
                  </label>
                )
              })}
            </div>
            <p className="text-xs text-fg-muted">
              {deliveryMode === "test"
                ? "Test mode queues environment=test mail to selected staff addresses only."
                : "Live mode schedules the send to the configured audience."}
            </p>
          </div>

          {deliveryMode === "test" ? (
            <section
              className="space-y-3 rounded-lg border border-border bg-surface-2/60 p-4"
              aria-labelledby="send-test-recipients-heading"
              data-testid="send-test-recipients"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  id="send-test-recipients-heading"
                  className="text-[13px] font-medium text-fg"
                >
                  Test recipients
                </h3>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-fg">
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={allTestEmailsSelected}
                    disabled={controlsDisabled}
                    data-testid="send-test-select-all"
                    onChange={toggleAllTestEmails}
                  />
                  <SelectionBox selected={allTestEmailsSelected} />
                  <span>Select all</span>
                </label>
              </div>
              <ul className="space-y-2">
                {SEND_TEST_RECIPIENT_EMAILS.map((email) => {
                  const selected = selectedTestEmailSet.has(email)
                  return (
                    <li key={email}>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-fg">
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={selected}
                          disabled={controlsDisabled}
                          data-testid={`send-test-recipient-${email}`}
                          onChange={() => toggleTestEmail(email)}
                        />
                        <SelectionBox selected={selected} />
                        <span className="font-mono text-[12px]">{email}</span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </section>
          ) : null}

          <FormField
            id="send-name"
            name="name"
            label="Send name"
            required
            error={form.formState.errors.name?.message}
            testIdPrefix="send"
            className={sendsFieldStackClass}
          >
            <input
              id="send-name"
              type="text"
              autoComplete="off"
              placeholder="e.g. Engagement · November push"
              aria-invalid={Boolean(form.formState.errors.name)}
              disabled={controlsDisabled}
              className={sendsFieldControlClass}
              {...form.register("name")}
            />
          </FormField>

          <div className="grid gap-7 sm:grid-cols-2 sm:gap-6">
            <FormField
              id="send-template"
              name="template_version_id"
              label="Template"
              required
              description="Published templates only."
              error={form.formState.errors.template_version_id?.message}
              testIdPrefix="send"
              className={sendsFieldStackClass}
            >
              <OptionSelect
                id="send-template"
                value={watched.template_version_id}
                options={templateOptions.map((option) => ({
                  value: option.versionId,
                  label: option.label,
                }))}
                placeholder="Select template"
                disabled={controlsDisabled}
                invalid={Boolean(form.formState.errors.template_version_id)}
                testId="send-template"
                onChange={(versionId) => {
                  const option = templateOptions.find(
                    (item) => item.versionId === versionId
                  )
                  setField("template_version_id", versionId)
                  if (option) {
                    setField("category_id", option.categoryId)
                  }
                }}
              />
            </FormField>

            <FormField
              id="send-category"
              name="category_id"
              label="Preference category"
              description="Filled from the template."
              testIdPrefix="send"
              className={sendsFieldStackClass}
            >
              <input
                id="send-category"
                className={sendsFieldControlClass}
                value={selectedTemplate?.categoryName ?? "—"}
                readOnly
                disabled
              />
            </FormField>

            <FormField
              id="send-sender"
              name="sender_id"
              label="Sender"
              required
              description="Active senders on verified domains."
              error={form.formState.errors.sender_id?.message}
              testIdPrefix="send"
              className={sendsFieldStackClass}
            >
              <OptionSelect
                id="send-sender"
                value={watched.sender_id}
                options={senderOptions}
                placeholder="Select sender"
                disabled={controlsDisabled}
                invalid={Boolean(form.formState.errors.sender_id)}
                testId="send-sender"
                onChange={(value) => setField("sender_id", value)}
              />
            </FormField>

            <FormField
              id="send-offer"
              name="offer_id"
              label="Offer"
              description="Optional. All offers sends without an offer filter."
              error={form.formState.errors.offer_id?.message}
              testIdPrefix="send"
              className={sendsFieldStackClass}
            >
              <OptionSelect
                id="send-offer"
                value={watched.offer_id}
                options={offerOptions}
                placeholder="All offers"
                disabled={controlsDisabled}
                invalid={Boolean(form.formState.errors.offer_id)}
                testId="send-offer"
                onChange={(value) => {
                  setField("offer_id", value)
                  const nextOffer = offers.find((item) => item.id === value)
                  if (nextOffer) {
                    setField("unsubscribe_mode", nextOffer.unsubscribe_mode)
                  }
                }}
              />
            </FormField>
          </div>
        </section>

        <div className="grid items-stretch gap-8 lg:grid-cols-2 lg:gap-6">
          <section
            className={sendsSectionClass}
            aria-labelledby="send-schedule-heading"
          >
            <div className="space-y-3">
              <EtDateTimePicker
                value={watched.scheduled_for}
                disabled={controlsDisabled}
                data-testid="send-scheduled-for"
                title="Schedule"
                titleId="send-schedule-heading"
                timeLabel="Send time (ET)"
                dateDisplay="inline"
                disablePastDates
                showUtcPreview={false}
                onChange={(utc) => setField("scheduled_for", utc.toISOString())}
              />
              {scheduledError ? (
                <p
                  className="text-caption text-destructive"
                  role="alert"
                  data-testid="send-scheduled-for-error"
                >
                  {scheduledError}
                </p>
              ) : null}
              <p
                role="note"
                className="flex items-start gap-2 rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-caption text-fg"
              >
                <InfoIcon
                  className="mt-0.5 size-3.5 shrink-0 text-info"
                  strokeWidth={1.75}
                  aria-hidden
                />
                <span>Schedule at least 5 minutes ahead (Eastern Time).</span>
              </p>
            </div>
          </section>

          <section
            className={sendsSectionClass}
            aria-labelledby="send-audience-heading"
          >
            <div className="space-y-1">
              <h2 id="send-audience-heading" className={headingClass}>
                Audience
              </h2>
              <p className="text-caption text-fg-muted">
                Choose who receives this send and how many recipients to
                include.
              </p>
            </div>

            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-2">
                <span
                  id="send-audience-scope-label"
                  className="block text-sm font-medium text-fg"
                >
                  Scope
                </span>
                <div
                  className={cn(
                    "grid grid-cols-3 gap-1 rounded-lg border border-border-strong bg-surface-2/40 p-1",
                    controlsDisabled && "opacity-50"
                  )}
                  role="radiogroup"
                  aria-labelledby="send-audience-scope-label"
                  data-testid="send-audience-scope"
                >
                  {AUDIENCE_SCOPE_OPTIONS.map((option) => {
                    const checked = watched.audience_scope === option.value
                    return (
                      <label
                        key={option.value}
                        className={cn(
                          segmentOptionClass(checked, controlsDisabled),
                          "px-2 py-2.5"
                        )}
                      >
                        <input
                          type="radio"
                          name="send-audience-scope"
                          value={option.value}
                          className="sr-only"
                          checked={checked}
                          disabled={controlsDisabled}
                          onChange={() =>
                            setField("audience_scope", option.value)
                          }
                          data-testid={`send-audience-${option.value}`}
                        />
                        {option.label}
                      </label>
                    )
                  })}
                </div>
              </div>

              {watched.audience_scope === "both" ? (
                <>
                  <VolumeField
                    id="send-lead-volume-value"
                    label="Lead volume"
                    mode={watched.volume_mode}
                    value={watched.volume_value}
                    error={form.formState.errors.volume_value?.message}
                    disabled={controlsDisabled}
                    descriptionId="send-lead-volume-description"
                    description="Percent of leads, or an absolute lead recipient count."
                    modeGroupName="send-lead-volume-mode"
                    testIdPrefix="send-volume"
                    onModeChange={(mode) => {
                      setField("volume_mode", mode)
                      if (mode === "percent" && watched.volume_value > 100) {
                        setField("volume_value", 100)
                      }
                    }}
                    onValueChange={(value) => setField("volume_value", value)}
                  />
                  <VolumeField
                    id="send-seed-volume-value"
                    label="Seed volume"
                    mode={watched.seed_volume_mode}
                    value={watched.seed_volume_value}
                    error={form.formState.errors.seed_volume_value?.message}
                    disabled={controlsDisabled}
                    descriptionId="send-seed-volume-description"
                    description="Percent of seeds, or an absolute seed recipient count."
                    modeGroupName="send-seed-volume-mode"
                    testIdPrefix="send-seed-volume"
                    onModeChange={(mode) => {
                      setField("seed_volume_mode", mode)
                      if (
                        mode === "percent" &&
                        watched.seed_volume_value > 100
                      ) {
                        setField("seed_volume_value", 100)
                      }
                    }}
                    onValueChange={(value) =>
                      setField("seed_volume_value", value)
                    }
                  />
                </>
              ) : (
                <VolumeField
                  id="send-volume-value"
                  label={
                    watched.audience_scope === "seed"
                      ? "Seed volume"
                      : "Lead volume"
                  }
                  mode={watched.volume_mode}
                  value={watched.volume_value}
                  error={form.formState.errors.volume_value?.message}
                  disabled={controlsDisabled}
                  descriptionId="send-volume-description"
                  description={
                    watched.audience_scope === "seed"
                      ? "Percent of seeds, or an absolute seed recipient count."
                      : "Percent of leads, or an absolute lead recipient count."
                  }
                  modeGroupName="send-volume-mode"
                  testIdPrefix="send-volume"
                  onModeChange={(mode) => {
                    setField("volume_mode", mode)
                    if (mode === "percent" && watched.volume_value > 100) {
                      setField("volume_value", 100)
                    }
                  }}
                  onValueChange={(value) => setField("volume_value", value)}
                />
              )}
            </div>
          </section>
        </div>

        <section
          className={sendsSectionClass}
          aria-labelledby="send-headers-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="send-headers-heading" className={headingClass}>
              Headers
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={headersFileInputRef}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                data-testid="send-upload-headers-json-input"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  void handleHeadersJsonUpload(file)
                }}
              />
              <button
                type="button"
                disabled={controlsDisabled}
                title={mutationDisabled.title}
                data-testid="send-upload-headers-json"
                className={sendsOutlineControl()}
                onClick={() => {
                  headersFileInputRef.current?.click()
                }}
              >
                <UploadIcon className="size-3.5" aria-hidden="true" />
                Upload JSON
              </button>
              <button
                type="button"
                disabled={controlsDisabled}
                title={mutationDisabled.title}
                data-testid="send-add-header"
                className={sendsOutlineControl()}
                onClick={() => {
                  customHeaders.append({ name: "", value: "" })
                }}
              >
                <PlusIcon className="size-3.5" aria-hidden="true" />
                Add header
              </button>
            </div>
          </div>
          <div className="space-y-4">
            <div className="flex flex-col gap-2">
              <span
                id="send-unsubscribe-mode-label"
                className="block text-sm font-medium text-fg"
              >
                Unsubscribe URL source
              </span>
              <div
                className={cn(
                  "grid max-w-xs grid-cols-2 gap-1 rounded-lg border border-border-strong bg-surface-2/40 p-1",
                  controlsDisabled && "opacity-50"
                )}
                role="radiogroup"
                aria-labelledby="send-unsubscribe-mode-label"
                data-testid="send-unsubscribe-mode"
              >
                {UNSUBSCRIBE_MODE_OPTIONS.map((option) => {
                  const checked = watched.unsubscribe_mode === option.value
                  return (
                    <label
                      key={option.value}
                      className={cn(
                        segmentOptionClass(checked, controlsDisabled),
                        "px-3 py-2"
                      )}
                    >
                      <input
                        type="radio"
                        name="unsubscribe_mode"
                        value={option.value}
                        checked={checked}
                        disabled={controlsDisabled}
                        className="sr-only"
                        data-testid={`send-unsubscribe-mode-${option.value}`}
                        onChange={() =>
                          setField("unsubscribe_mode", option.value)
                        }
                      />
                      <span>{option.label}</span>
                    </label>
                  )
                })}
              </div>
            </div>
            <div className="space-y-2">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-start">
                <FormField
                  id="send-list-unsubscribe-name"
                  label="Header name"
                  className={sendsFieldStackClass}
                >
                  <input
                    id="send-list-unsubscribe-name"
                    className={cn(
                      sendsFieldControlClass,
                      "font-mono text-[13px]"
                    )}
                    value="List-Unsubscribe"
                    readOnly
                    disabled
                  />
                </FormField>
                <FormField
                  id="send-list-unsubscribe"
                  label="Header value"
                  error={form.formState.errors.custom_unsubscribe_url?.message}
                  className={sendsFieldStackClass}
                >
                  {watched.unsubscribe_mode === "custom" ? (
                    <input
                      id="send-list-unsubscribe"
                      type="url"
                      data-testid="send-list-unsubscribe-value"
                      placeholder={`https://example.com/unsubscribe (Hub appends ?token=; default: ${hubOrigin}/unsubscribe/{token})`}
                      disabled={controlsDisabled}
                      aria-invalid={Boolean(
                        form.formState.errors.custom_unsubscribe_url
                      )}
                      className={cn(
                        sendsFieldControlClass,
                        "font-mono text-[13px]"
                      )}
                      {...form.register("custom_unsubscribe_url")}
                    />
                  ) : (
                    <input
                      id="send-list-unsubscribe"
                      data-testid="send-list-unsubscribe-value"
                      className={cn(
                        sendsFieldControlClass,
                        "font-mono text-[13px]"
                      )}
                      value={resolvedListUnsubscribe}
                      readOnly
                      disabled
                    />
                  )}
                </FormField>
                <div className="hidden sm:block sm:w-12" aria-hidden="true" />
              </div>
              <p className="text-xs text-fg-muted">
                {resolvedUnsubscribeDescription}
              </p>
            </div>
            <div
              className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-start"
              data-testid="send-list-unsubscribe-post-row"
            >
              <FormField
                id="send-list-unsubscribe-post-name"
                label="Header name"
                className={sendsFieldStackClass}
              >
                <input
                  id="send-list-unsubscribe-post-name"
                  className={cn(
                    sendsFieldControlClass,
                    "font-mono text-[13px]"
                  )}
                  value="List-Unsubscribe-Post"
                  readOnly
                  disabled
                />
              </FormField>
              <FormField
                id="send-list-unsubscribe-post"
                label="Header value"
                className={sendsFieldStackClass}
              >
                <input
                  id="send-list-unsubscribe-post"
                  className={cn(
                    sendsFieldControlClass,
                    "font-mono text-[13px]"
                  )}
                  value="List-Unsubscribe=One-Click"
                  readOnly
                  disabled
                />
              </FormField>
              <div className="hidden sm:block sm:w-12" aria-hidden="true" />
            </div>
          </div>
          {customHeaders.fields.length > 0 ? (
            <ul className="space-y-4" data-testid="send-custom-headers">
              {customHeaders.fields.map((field, index) => {
                const nameError =
                  form.formState.errors.custom_headers?.[index]?.name?.message
                const valueError =
                  form.formState.errors.custom_headers?.[index]?.value?.message
                return (
                  <li
                    key={field.id}
                    className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-start"
                    data-testid="send-custom-header-row"
                  >
                    <FormField
                      id={`send-custom-header-name-${index}`}
                      label="Header name"
                      error={nameError}
                      className={sendsFieldStackClass}
                    >
                      <input
                        id={`send-custom-header-name-${index}`}
                        type="text"
                        placeholder="X-Campaign-Tag"
                        disabled={controlsDisabled}
                        aria-invalid={Boolean(nameError)}
                        data-testid={`send-custom-header-name-${index}`}
                        className={cn(
                          sendsFieldControlClass,
                          "font-mono text-[13px]"
                        )}
                        {...form.register(`custom_headers.${index}.name`)}
                      />
                    </FormField>
                    <FormField
                      id={`send-custom-header-value-${index}`}
                      label="Header value"
                      error={valueError}
                      className={sendsFieldStackClass}
                    >
                      <input
                        id={`send-custom-header-value-${index}`}
                        type="text"
                        placeholder="spring-2026"
                        disabled={controlsDisabled}
                        aria-invalid={Boolean(valueError)}
                        data-testid={`send-custom-header-value-${index}`}
                        className={cn(
                          sendsFieldControlClass,
                          "font-mono text-[13px]"
                        )}
                        {...form.register(`custom_headers.${index}.value`)}
                      />
                    </FormField>
                    <button
                      type="button"
                      disabled={controlsDisabled}
                      title={mutationDisabled.title}
                      aria-label={`Remove header ${index + 1}`}
                      data-testid={`send-remove-header-${index}`}
                      className={sendsOutlineControl(
                        "h-12 w-12 shrink-0 rounded-lg p-0 sm:mt-9"
                      )}
                      onClick={() => {
                        customHeaders.remove(index)
                      }}
                    >
                      <Trash2Icon className="size-4" aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </section>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link
            href={
              initial ? `/sends/${encodeURIComponent(initial.id)}` : "/sends"
            }
            className={sendsOutlineControl()}
            data-testid="send-form-cancel"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={controlsDisabled}
            title={mutationDisabled.title}
            data-testid="send-save-draft"
            className={sendsOutlineControl()}
          >
            {submit.isPending && !testSend.isPending ? "Saving…" : "Save draft"}
          </button>
          {deliveryMode === "test" ? (
            <button
              type="button"
              disabled={controlsDisabled || selectedTestEmails.length === 0}
              title={mutationDisabled.title}
              data-testid="send-test-send-now"
              className={sendsPrimaryControl()}
              onClick={() => {
                requestTestSend()
              }}
            >
              {testSend.isPending ? "Sending…" : "Test Send Now"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={controlsDisabled}
            title={mutationDisabled.title}
            data-testid="send-schedule"
            className={
              deliveryMode === "test"
                ? sendsOutlineControl()
                : sendsPrimaryControl()
            }
            onClick={() => {
              void requestSchedule()
            }}
          >
            Schedule
          </button>
        </div>
      </form>

      <aside
        className={cn(
          sendsSectionClass,
          "space-y-5 lg:sticky lg:top-[calc(3.5rem+2.75rem+0.75rem)]"
        )}
        aria-labelledby="send-checklist-heading"
        data-testid="send-checklist"
      >
        <h2 id="send-checklist-heading" className={headingClass}>
          Before it goes out
        </h2>
        <dl className="space-y-3 text-sm">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-fg-muted">Template</dt>
            <dd className="min-w-0 truncate text-right text-fg">
              {selectedTemplate?.label ?? "Not selected"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-fg-muted">Sender</dt>
            <dd className="min-w-0 truncate text-right text-fg">
              {selectedSender?.label ?? "Not selected"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-fg-muted">Offer</dt>
            <dd className="min-w-0 truncate text-right text-fg">
              {selectedOffer?.label ?? "All offers"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-fg-muted">Scheduled</dt>
            <dd className="text-right">
              <EtDateTime
                value={watched.scheduled_for}
                className="text-sm text-fg"
              />
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-fg-muted">Audience</dt>
            <dd className="text-right text-fg capitalize">
              {watched.audience_scope}
            </dd>
          </div>
          {watched.audience_scope === "both" ? (
            <>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-fg-muted">Lead volume</dt>
                <dd className="text-right text-fg tabular-nums">
                  {formatVolumeLabel(watched.volume_mode, watched.volume_value)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-fg-muted">Seed volume</dt>
                <dd className="text-right text-fg tabular-nums">
                  {formatVolumeLabel(
                    watched.seed_volume_mode,
                    watched.seed_volume_value
                  )}
                </dd>
              </div>
            </>
          ) : (
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-fg-muted">
                {watched.audience_scope === "seed"
                  ? "Seed volume"
                  : "Lead volume"}
              </dt>
              <dd className="text-right text-fg tabular-nums">
                {formatVolumeLabel(watched.volume_mode, watched.volume_value)}
              </dd>
            </div>
          )}
        </dl>
        <div className="space-y-2 border-t border-border pt-4">
          <h3 className="text-sm font-medium text-fg">Will send to</h3>
          <p className="text-caption text-fg-muted">
            Recipient estimates run at send time. Recipients who are suppressed,
            opted out, or over the frequency cap are skipped when dispatch
            starts, so no count is shown here.
          </p>
        </div>
        <p className="text-caption text-fg-muted">
          Scheduling locks this configuration. After that, cancel the send and
          create a new one to change it.
        </p>
      </aside>

      <ConfirmDialog
        open={scheduleValues != null}
        onOpenChange={(open) => {
          if (!open) {
            setScheduleValues(null)
          }
        }}
        title="Schedule this send?"
        description="Once scheduled, the configuration is locked. You can still cancel it before it finishes."
        confirmLabel="Schedule send"
        confirmPhrase={scheduleValues?.name.trim()}
        onConfirm={() => {
          if (scheduleValues) {
            submit.mutate(
              { values: scheduleValues, schedule: true },
              { onError: handleError }
            )
          }
        }}
      />
    </div>
  )
}
