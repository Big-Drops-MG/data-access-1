"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { z } from "zod"

import { appCardHeaderClass } from "@/components/app/card-styles"
import { useOfferSelection } from "@/components/app/offer-provider"
import { FormField } from "@/components/app/form-field"
import { InlineErrorCard } from "@/components/app/inline-error-card"
import { useMutationDisabledProps } from "@/components/app/online-status"
import { PageHeader } from "@/components/app/page-header"
import { StatusBadge } from "@/components/app/status-badge"
import {
  createTemplate,
  createTemplateVersion,
  fetchArohaaMergeTags,
  fetchEmailCategories,
  fetchTemplate,
  previewTemplate,
  publishTemplateVersion,
  testSendTemplate,
  type EmailType,
} from "@/features/templates/api"
import {
  EMAIL_TYPE_OPTIONS,
  preferenceCategoryLabel,
} from "@/features/templates/email-type"
import {
  buildMergeTagChips,
  engagementComplianceMessage,
  PREVIEW_SAMPLE_MERGE,
  publishBlockMessage,
} from "@/features/templates/merge-tags"
import { SendTestDialog } from "@/features/templates/send-test-dialog"
import { TemplateAssetsDialog } from "@/features/templates/template-assets-dialog"
import { TemplatePreviewFrame } from "@/features/templates/template-preview-frame"
import { templatePublishLabel } from "@/features/templates/template-status"
import {
  templatesFieldControlClass,
  templatesFieldStackClass,
  templatesOutlineControl,
  templatesPrimaryControl,
  templatesSectionClass,
  templatesSelectContentClass,
  templatesSelectItemClass,
  templatesSelectTriggerClass,
  templatesTextareaClass,
} from "@/features/templates/templates-ui"
import { isApiError } from "@/lib/api-client"
import { applyServerErrors, useAppForm } from "@/lib/form"
import { detailQueryKey, listQueryKey } from "@/lib/query-keys"
import { detailQueryOptions, listQueryOptions } from "@/lib/query-options"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { cn } from "@workspace/ui/lib/utils"

const emailTypeSchema = z.enum(["thank_you", "feedback_request", "engagement"])

type EditorFormValues = {
  name: string
  email_type: string
  subject: string
  body_source: string
}

const editorSchema = z
  .object({
    name: z.string().trim().min(1, "Template name is required").max(200),
    email_type: z.string(),
    subject: z.string().min(1, "Subject is required").max(998),
    body_source: z.string().min(1, "HTML source is required").max(500_000),
  })
  .strict()
  .superRefine((values, ctx) => {
    if (!emailTypeSchema.safeParse(values.email_type).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose an email type",
        path: ["email_type"],
      })
    }
  })

function readTemplateDraft(key: string): EditorFormValues | null {
  if (typeof window === "undefined" || !key) {
    return null
  }
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw) as Partial<EditorFormValues>
    if (!parsed || typeof parsed !== "object") {
      return null
    }
    return {
      name: typeof parsed.name === "string" ? parsed.name : "",
      email_type:
        typeof parsed.email_type === "string" ? parsed.email_type : "",
      subject: typeof parsed.subject === "string" ? parsed.subject : "",
      body_source:
        typeof parsed.body_source === "string" ? parsed.body_source : "",
    }
  } catch {
    return null
  }
}

function apiErrorDetailMessage(error: unknown, fallback: string): string {
  if (!isApiError(error)) {
    return fallback
  }
  const detail = error.details
    .find((item) => item.message.trim())
    ?.message.trim()
  return detail || error.message || fallback
}

function writeTemplateDraft(key: string, values: EditorFormValues): void {
  if (typeof window === "undefined" || !key) {
    return
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(values))
  } catch {
    // Ignore storage quota or private mode errors.
  }
}

function clearTemplateDraft(key: string): void {
  if (typeof window === "undefined" || !key) {
    return
  }
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Ignore storage errors.
  }
}

type TemplateEditorPageProps = {
  mode: "create" | "edit"
  templateId?: string
  canWrite: boolean
  operatorEmail?: string | null
}

function checklistItems(input: {
  name: string
  emailType: string
  subject: string
  body: string
  hasVersion: boolean
}): { id: string; label: string; done: boolean }[] {
  return [
    {
      id: "name",
      label: "Add a template name",
      done: input.name.trim().length > 0,
    },
    {
      id: "type",
      label: "Choose an email type",
      done: input.emailType.length > 0,
    },
    {
      id: "subject",
      label: "Add a subject line",
      done: input.subject.trim().length > 0,
    },
    {
      id: "html",
      label: "Add HTML content",
      done: input.body.trim().length > 0,
    },
    {
      id: "draft",
      label: input.hasVersion ? "First draft saved" : "Create the first draft",
      done: input.hasVersion,
    },
  ]
}

export function TemplateEditorPage({
  mode,
  templateId,
  canWrite,
  operatorEmail = null,
}: TemplateEditorPageProps) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const mutationDisabled = useMutationDisabledProps()
  const { selectedOfferId, selectedOffer } = useOfferSelection()

  const detailQuery = useQuery({
    ...detailQueryOptions("templates", templateId ?? "", () =>
      fetchTemplate(templateId!)
    ),
    enabled: mode === "edit" && Boolean(templateId),
  })

  const categoriesQuery = useQuery({
    ...listQueryOptions("email-categories", () => fetchEmailCategories()),
    enabled: mode === "create" || canWrite,
  })

  const arohaaMergeTagsQuery = useQuery(
    listQueryOptions("arohaa-merge-tags", () => fetchArohaaMergeTags())
  )
  const arohaaMergeTags = useMemo(
    () => arohaaMergeTagsQuery.data?.data ?? [],
    [arohaaMergeTagsQuery.data?.data]
  )

  const template = detailQuery.data ?? null
  const categories = useMemo(
    () => categoriesQuery.data?.data ?? [],
    [categoriesQuery.data?.data]
  )

  const latestVersion = template?.versions[0] ?? null
  const defaultVersionId =
    template?.current_version_id ?? template?.versions[0]?.id ?? null

  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null
  )
  const [previewHtml, setPreviewHtml] = useState<string | null>(null)
  const [testSendOpen, setTestSendOpen] = useState(false)
  const [assetsOpen, setAssetsOpen] = useState(false)
  const activeVersionId = selectedVersionId ?? defaultVersionId
  const activeVersion =
    template?.versions.find((item) => item.id === activeVersionId) ?? null
  const draftStorageKey =
    mode === "create"
      ? "eh:template-draft:new"
      : `eh:template-draft:${templateId ?? ""}`
  const draftHydratedRef = useRef(false)

  const form = useAppForm(editorSchema, {
    defaultValues: {
      name: "",
      email_type: "",
      subject: "",
      body_source: "",
    },
  })
  const dirty = form.formState.isDirty || mode === "create"

  useEffect(() => {
    if (mode !== "create") {
      return
    }
    const saved = readTemplateDraft(draftStorageKey)
    if (saved) {
      form.reset(saved)
    }
    draftHydratedRef.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restore draft once on mount
  }, [mode, draftStorageKey])

  useEffect(() => {
    if (mode !== "edit" || !template || !activeVersionId) {
      return
    }
    const version =
      template.versions.find((item) => item.id === activeVersionId) ?? null
    if (!version) {
      return
    }
    const saved = readTemplateDraft(draftStorageKey)
    if (saved && !draftHydratedRef.current) {
      form.reset(saved, { keepDefaultValues: false })
      draftHydratedRef.current = true
      return
    }
    form.reset({
      name: template.name,
      email_type: template.email_type,
      subject: version.subject,
      body_source: version.body_source,
    })
    draftHydratedRef.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load selected version into the form
  }, [mode, template?.id, activeVersionId, latestVersion?.id, draftStorageKey])

  const watchedName = form.watch("name")
  const watchedType = form.watch("email_type")
  const watchedSubject = form.watch("subject")
  const watchedBody = form.watch("body_source")
  const canPreview = Boolean(watchedBody?.trim())

  useEffect(() => {
    if (!draftHydratedRef.current) {
      return
    }
    const hasAnyValue = Boolean(
      watchedName?.trim() ||
      watchedType?.trim() ||
      watchedSubject?.trim() ||
      watchedBody?.trim()
    )
    if (hasAnyValue) {
      writeTemplateDraft(draftStorageKey, {
        name: watchedName ?? "",
        email_type: watchedType ?? "",
        subject: watchedSubject ?? "",
        body_source: watchedBody ?? "",
      })
    } else {
      clearTemplateDraft(draftStorageKey)
    }
  }, [draftStorageKey, watchedName, watchedType, watchedSubject, watchedBody])

  const selectedCategory = useMemo(() => {
    if (!watchedType) {
      return undefined
    }
    return categories.find((category) => category.key === watchedType)
  }, [categories, watchedType])

  const emailTypeValue = (watchedType || template?.email_type || undefined) as
    EmailType | undefined

  const mergeChips = useMemo(
    () =>
      buildMergeTagChips(
        emailTypeValue,
        watchedSubject ?? "",
        watchedBody ?? "",
        arohaaMergeTags
      ),
    [arohaaMergeTags, emailTypeValue, watchedSubject, watchedBody]
  )

  const complianceNote = engagementComplianceMessage(
    emailTypeValue,
    watchedBody ?? ""
  )
  const blockMessage = publishBlockMessage(
    emailTypeValue,
    watchedSubject ?? "",
    watchedBody ?? ""
  )

  const checklist = checklistItems({
    name: watchedName ?? "",
    emailType: watchedType ?? "",
    subject: watchedSubject ?? "",
    body: watchedBody ?? "",
    hasVersion: (template?.versions.length ?? 0) > 0,
  })

  const previewMutation = useMutation({
    mutationFn: () =>
      previewTemplate({
        subject: watchedSubject?.trim() || "Preview",
        body_source: watchedBody,
        email_type: emailTypeValue,
        offer_id: selectedOfferId,
        template_id: mode === "edit" ? (templateId ?? null) : null,
        merge_data:
          emailTypeValue === "engagement"
            ? Object.fromEntries(
                Object.entries(PREVIEW_SAMPLE_MERGE).filter(
                  ([key]) => key !== "tier_label"
                )
              )
            : PREVIEW_SAMPLE_MERGE,
      }),
    onSuccess: (result) => {
      setPreviewHtml(result.html)
    },
    onError: (error) => {
      toast.error(apiErrorDetailMessage(error, "Could not render preview"))
    },
  })

  useEffect(() => {
    if (!canPreview) {
      return
    }
    const handle = window.setTimeout(() => {
      previewMutation.mutate()
    }, 450)
    return () => window.clearTimeout(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- debounce on content only
  }, [
    watchedSubject,
    watchedBody,
    watchedType,
    selectedOfferId,
    canPreview,
    templateId,
    mode,
  ])

  const displayPreviewHtml = canPreview ? previewHtml : null

  function insertAssetMarkup(markup: string) {
    const current = form.getValues("body_source") ?? ""
    const field = document.getElementById("template-body-source")
    if (field instanceof HTMLTextAreaElement) {
      const start = field.selectionStart ?? current.length
      const end = field.selectionEnd ?? start
      const next = `${current.slice(0, start)}${markup}${current.slice(end)}`
      form.setValue("body_source", next, {
        shouldDirty: true,
        shouldValidate: true,
      })
      const cursor = start + markup.length
      window.requestAnimationFrame(() => {
        field.focus()
        field.setSelectionRange(cursor, cursor)
      })
      return
    }
    const separator = current.length > 0 && !current.endsWith("\n") ? "\n" : ""
    form.setValue("body_source", `${current}${separator}${markup}`, {
      shouldDirty: true,
      shouldValidate: true,
    })
  }

  function mapFormError(error: unknown, fallback: string) {
    const { fieldMapped, unmapped } = applyServerErrors(
      error,
      form.setError,
      form.getValues()
    )
    if (!fieldMapped || unmapped.length > 0) {
      toast.error(unmapped[0]?.message ?? fallback)
    }
  }

  const createDraftMutation = useMutation({
    mutationFn: async (values: EditorFormValues) => {
      const emailType = emailTypeSchema.parse(values.email_type)
      const category = categories.find((item) => item.key === emailType)
      if (!category) {
        throw new Error("No preference category matches that email type.")
      }
      const created = await createTemplate({
        name: values.name,
        category_id: category.id,
        email_type: emailType,
        ...(selectedOfferId ? { offer_id: selectedOfferId } : {}),
      })
      await createTemplateVersion(created.id, {
        subject: values.subject,
        body_source: values.body_source,
      })
      return created
    },
    meta: { skipConflictDialog: true },
    onSuccess: async (created) => {
      clearTemplateDraft(draftStorageKey)
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("templates"),
      })
      toast.success("Draft created")
      router.push(`/templates/${encodeURIComponent(created.id)}`)
    },
    onError: (error) => {
      mapFormError(
        error,
        error instanceof Error ? error.message : "Could not create draft"
      )
    },
  })

  const saveVersionMutation = useMutation({
    mutationFn: async (values: EditorFormValues) => {
      if (!templateId) {
        throw new Error("Missing template id")
      }
      return createTemplateVersion(templateId, {
        subject: values.subject,
        body_source: values.body_source,
      })
    },
    meta: { skipConflictDialog: true },
    onSuccess: async (version) => {
      clearTemplateDraft(draftStorageKey)
      await queryClient.invalidateQueries({
        queryKey: detailQueryKey("templates", templateId!),
      })
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("templates"),
      })
      setSelectedVersionId(version.id)
      toast.success(`Saved v${version.version_no}`)
    },
    onError: (error) => {
      mapFormError(error, "Could not save version")
    },
  })

  const publishMutation = useMutation({
    mutationFn: async (versionId: string) => {
      if (!templateId) {
        throw new Error("Missing template id")
      }
      return publishTemplateVersion(templateId, versionId)
    },
    meta: { skipConflictDialog: true },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: detailQueryKey("templates", templateId!),
      })
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("templates"),
      })
      toast.success("Template published")
    },
    onError: (error) => {
      toast.error(apiErrorDetailMessage(error, "Could not publish"))
    },
  })

  const testSendMutation = useMutation({
    mutationFn: async (target: { toSelf: true } | { emails: string[] }) => {
      if (!templateId || !activeVersionId) {
        throw new Error("Save a version before sending a test")
      }
      if ("toSelf" in target) {
        await testSendTemplate(
          templateId,
          activeVersionId,
          PREVIEW_SAMPLE_MERGE,
          selectedOfferId,
          undefined,
          true
        )
        return { count: 1, label: operatorEmail?.trim() || null }
      }
      const targets = [
        ...new Set(target.emails.map((value) => value.trim()).filter(Boolean)),
      ]
      for (const email of targets) {
        await testSendTemplate(
          templateId,
          activeVersionId,
          PREVIEW_SAMPLE_MERGE,
          selectedOfferId,
          email
        )
      }
      return {
        count: targets.length,
        label: targets.length === 1 ? (targets[0] ?? null) : null,
      }
    },
    meta: { skipConflictDialog: true },
    onSuccess: (result) => {
      setTestSendOpen(false)
      void queryClient.invalidateQueries({
        queryKey: listQueryKey("template-test-recipients"),
      })
      toast.success(
        result.count > 1
          ? `Test queued for ${result.count} addresses`
          : result.label
            ? `Test queued for ${result.label}`
            : "Test email queued"
      )
    },
    onError: (error) => {
      if (
        isApiError(error) &&
        error.details.some((detail) => detail.path === "email")
      ) {
        return
      }
      if (
        isApiError(error) &&
        error.details.some(
          (detail) => detail.path === "route" && detail.message === "no_route"
        )
      ) {
        const offerLabel = selectedOffer
          ? `${selectedOffer.external_ref} · ${selectedOffer.name}`
          : null
        toast.error(
          offerLabel
            ? `No active email route for this type on ${offerLabel}. Open Email routes and add one for that offer with a published template.`
            : "No active default email route for this type. Open Email routes, create one with No offer, and use a published template."
        )
        return
      }
      toast.error(isApiError(error) ? error.message : "Could not send test")
    },
  })

  const canCreateDraft =
    canWrite &&
    mode === "create" &&
    checklist.slice(0, 4).every((item) => item.done) &&
    !createDraftMutation.isPending

  const canSaveVersion =
    canWrite &&
    mode === "edit" &&
    dirty &&
    Boolean(watchedSubject?.trim()) &&
    Boolean(watchedBody?.trim()) &&
    !saveVersionMutation.isPending

  const canPublish =
    canWrite &&
    mode === "edit" &&
    Boolean(activeVersionId) &&
    !dirty &&
    !blockMessage &&
    !publishMutation.isPending

  const title =
    mode === "create" ? "New template" : (template?.name ?? "Template")

  const statusLabel = template
    ? templatePublishLabel(template)
    : mode === "create"
      ? "Unsaved"
      : null

  if (mode === "edit" && detailQuery.isError) {
    return (
      <InlineErrorCard
        message={
          isApiError(detailQuery.error)
            ? detailQuery.error.message
            : "Could not load template."
        }
        requestId={
          isApiError(detailQuery.error) ? detailQuery.error.requestId : null
        }
        onRetry={() => {
          void detailQuery.refetch()
        }}
      />
    )
  }

  return (
    <div className="space-y-8" data-testid="template-editor-page">
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: "Templates", href: "/templates" },
          { label: mode === "create" ? "New template" : title },
        ]}
        titleBadge={
          <div className="flex flex-wrap items-center gap-2">
            {statusLabel ? (
              <StatusBadge
                variant={statusLabel === "Published" ? "ok" : "neutral"}
              >
                {statusLabel}
              </StatusBadge>
            ) : null}
            <StatusBadge variant="neutral" data-testid="template-version-chip">
              {`Version: ${
                activeVersion
                  ? `v${activeVersion.version_no}`
                  : latestVersion
                    ? `v${latestVersion.version_no}`
                    : "—"
              }`}
            </StatusBadge>
          </div>
        }
        meta={
          template ? (
            <span className="font-mono text-[12px] text-fg-muted">
              {template.id}
              <span className="mx-2 text-border">·</span>
              {template.email_type}
              <span className="mx-2 text-border">·</span>
              {template.category_name}
            </span>
          ) : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={templatesOutlineControl()}
              disabled={!canWrite || mutationDisabled.disabled}
              onClick={() => setAssetsOpen(true)}
              data-testid="template-assets-open"
            >
              Assets
            </button>
            {mode === "edit" ? (
              <button
                type="button"
                className={templatesOutlineControl()}
                disabled={
                  !canWrite ||
                  !activeVersionId ||
                  dirty ||
                  testSendMutation.isPending ||
                  mutationDisabled.disabled
                }
                onClick={() => setTestSendOpen(true)}
                data-testid="template-test-send"
              >
                Test
              </button>
            ) : (
              <button
                type="button"
                className={templatesOutlineControl()}
                disabled
                data-testid="template-test-send"
              >
                Test
              </button>
            )}
            <Link
              href="/templates"
              className={templatesOutlineControl()}
              data-testid="template-cancel"
            >
              Cancel
            </Link>
            {mode === "create" ? (
              <button
                type="button"
                className={templatesPrimaryControl()}
                disabled={!canCreateDraft || mutationDisabled.disabled}
                onClick={form.handleSubmit((values) =>
                  createDraftMutation.mutate(values)
                )}
                data-testid="template-create-draft"
              >
                Create draft
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={templatesOutlineControl()}
                  disabled={!canSaveVersion || mutationDisabled.disabled}
                  onClick={form.handleSubmit((values) =>
                    saveVersionMutation.mutate(values)
                  )}
                  data-testid="template-save-version"
                >
                  Save version
                </button>
                <button
                  type="button"
                  className={templatesPrimaryControl()}
                  disabled={!canPublish || mutationDisabled.disabled}
                  onClick={() => {
                    if (activeVersionId) {
                      publishMutation.mutate(activeVersionId)
                    }
                  }}
                  data-testid="template-publish"
                >
                  {latestVersion
                    ? `Publish v${latestVersion.version_no}`
                    : "Publish"}
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(22rem,0.85fr)] lg:gap-10">
        <div className="space-y-8">
          <section
            className={templatesSectionClass}
            aria-labelledby="template-details-heading"
          >
            <h2 id="template-details-heading" className={appCardHeaderClass}>
              Template details
            </h2>
            <FormField
              id="template-name"
              label="Template name"
              name="name"
              required
              error={form.formState.errors.name?.message}
              testIdPrefix="template"
              className={templatesFieldStackClass}
            >
              <input
                id="template-name"
                className={templatesFieldControlClass}
                placeholder="e.g. Engagement · November update"
                disabled={!canWrite || mode === "edit"}
                {...form.register("name")}
              />
            </FormField>
            <div className="grid gap-7 sm:grid-cols-2 sm:gap-6">
              <FormField
                id="template-email-type"
                label="Email type"
                name="email_type"
                required
                error={form.formState.errors.email_type?.message}
                testIdPrefix="template"
                className={templatesFieldStackClass}
              >
                <Select
                  value={watchedType}
                  disabled={!canWrite || mode === "edit"}
                  onValueChange={(next) => {
                    if (next == null) {
                      return
                    }
                    form.setValue("email_type", next, {
                      shouldDirty: true,
                      shouldValidate: true,
                      shouldTouch: true,
                    })
                  }}
                >
                  <SelectTrigger
                    id="template-email-type"
                    size="default"
                    aria-invalid={Boolean(form.formState.errors.email_type)}
                    data-testid="template-email-type"
                    className={templatesSelectTriggerClass}
                  >
                    <SelectValue placeholder="Select email type" />
                  </SelectTrigger>
                  <SelectContent
                    align="start"
                    side="bottom"
                    sideOffset={8}
                    alignItemWithTrigger
                    className={templatesSelectContentClass}
                  >
                    {EMAIL_TYPE_OPTIONS.map((option) => (
                      <SelectItem
                        key={option.value}
                        value={option.value}
                        className={templatesSelectItemClass}
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField
                id="template-preference-category"
                label="Preference category"
                name="preference_category"
                description="Filled from the email type."
                testIdPrefix="template"
                className={templatesFieldStackClass}
              >
                <input
                  id="template-preference-category"
                  className={templatesFieldControlClass}
                  value={preferenceCategoryLabel(
                    emailTypeValue,
                    selectedCategory?.name ?? template?.category_name
                  )}
                  readOnly
                  disabled
                />
              </FormField>
            </div>
          </section>

          <section
            className={templatesSectionClass}
            aria-labelledby="template-content-heading"
          >
            <h2 id="template-content-heading" className={appCardHeaderClass}>
              Content
            </h2>
            <FormField
              id="template-subject"
              label="Subject"
              name="subject"
              required
              error={form.formState.errors.subject?.message}
              testIdPrefix="template"
              className={templatesFieldStackClass}
            >
              <input
                id="template-subject"
                className={templatesFieldControlClass}
                disabled={!canWrite}
                {...form.register("subject")}
              />
            </FormField>
            <FormField
              id="template-body-source"
              label="HTML source"
              name="body_source"
              required
              error={form.formState.errors.body_source?.message}
              description="Use supported merge tags to personalize the message."
              testIdPrefix="template"
              className={templatesFieldStackClass}
            >
              <textarea
                id="template-body-source"
                rows={18}
                className={templatesTextareaClass}
                disabled={!canWrite}
                {...form.register("body_source")}
              />
            </FormField>
          </section>

          <section
            className={templatesSectionClass}
            aria-labelledby="template-merge-heading"
          >
            <div className="space-y-2">
              <h2 id="template-merge-heading" className={appCardHeaderClass}>
                Merge tags
              </h2>
              <p className="text-sm text-fg-muted">
                Available merge tags. Unused tags are grey and used tags turn
                green.
              </p>
            </div>
            <ul className="flex flex-wrap gap-2.5">
              {arohaaMergeTagsQuery.isPending ? (
                <li className="text-sm text-fg-muted">
                  Loading Arohaa merge tags…
                </li>
              ) : mergeChips.length === 0 ? (
                <li className="text-sm text-fg-muted">
                  No Arohaa merge tags synced yet.
                </li>
              ) : (
                mergeChips.map((chip) => (
                  <li key={chip.name}>
                    <span
                      className={cn(
                        "inline-flex rounded-md border px-2.5 py-1 font-mono text-[12px]",
                        chip.tone === "unsupported"
                          ? "border-err/30 bg-err/10 text-err"
                          : chip.tone === "required"
                            ? "border-ok/30 bg-ok/10 text-ok"
                            : chip.tone === "available"
                              ? "border-ok/30 bg-ok/10 text-ok"
                              : "border-border bg-surface-2 text-fg-muted"
                      )}
                      title={chip.hint}
                    >
                      {`{{${chip.name}}}`}
                      {chip.tone === "unsupported" ? " · Not sent" : ""}
                    </span>
                  </li>
                ))
              )}
            </ul>
            {complianceNote ? (
              <p className="text-sm leading-relaxed text-fg-muted">
                {complianceNote}
              </p>
            ) : null}
            {blockMessage ? (
              <p
                className="rounded-lg border border-err/30 bg-err/10 px-4 py-3 text-sm leading-relaxed text-err"
                role="alert"
                data-testid="template-publish-block"
              >
                {blockMessage}
              </p>
            ) : null}
          </section>
        </div>

        <aside className="space-y-8 lg:sticky lg:top-[7.5rem] lg:self-start">
          <TemplatePreviewFrame
            html={displayPreviewHtml}
            isLoading={previewMutation.isPending && !displayPreviewHtml}
          />
        </aside>
      </div>
      <TemplateAssetsDialog
        open={assetsOpen}
        onOpenChange={setAssetsOpen}
        templateId={mode === "edit" ? (templateId ?? null) : null}
        canWrite={canWrite}
        onInsert={insertAssetMarkup}
      />
      {mode === "edit" ? (
        <SendTestDialog
          open={testSendOpen}
          onOpenChange={(open) => {
            setTestSendOpen(open)
            if (!open) testSendMutation.reset()
          }}
          pending={testSendMutation.isPending}
          disabled={mutationDisabled.disabled}
          offerId={selectedOfferId}
          emailType={template?.email_type ?? null}
          operatorEmail={operatorEmail}
          emailError={
            isApiError(testSendMutation.error)
              ? (testSendMutation.error.details.find(
                  (detail) => detail.path === "email"
                )?.message ?? null)
              : null
          }
          onClearError={() => testSendMutation.reset()}
          onSend={(target) => testSendMutation.mutate(target)}
        />
      ) : null}
    </div>
  )
}
