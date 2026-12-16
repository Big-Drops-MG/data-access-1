"use client"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { isTemplateAssetAlias } from "@workspace/shared/client"
import { Trash2, Upload, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { CopyButton } from "@/components/app/copy-button"
import {
  deleteTemplateAsset,
  fetchTemplateAssets,
  updateTemplateAssetAlias,
} from "@/features/templates/api"
import {
  assetCardFromRecord,
  createUploadingAssetCard,
  formatAssetBytes,
  revokeTemplateAssetPreview,
  TEMPLATE_ASSET_ACCEPT,
  TEMPLATE_ASSET_MAX_BYTES,
  templateAssetImgTag,
  uploadTemplateAsset,
  validateTemplateAssetFile,
  type TemplateAssetCard,
  type UploadedTemplateAsset,
} from "@/features/templates/template-assets"
import { templatesOutlineControl } from "@/features/templates/templates-ui"
import { isApiError } from "@/lib/api-client"
import { listQueryKey } from "@/lib/query-keys"
import { listQueryOptions } from "@/lib/query-options"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog"
import { cn } from "@workspace/ui/lib/utils"

type TemplateAssetsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  templateId: string | null
  canWrite: boolean
  onInsert: (markup: string) => void
}

function errorMessage(error: unknown, fallback: string): string {
  return isApiError(error) ? error.message : fallback
}

export function TemplateAssetsDialog({
  open,
  onOpenChange,
  templateId,
  canWrite,
  onInsert,
}: TemplateAssetsDialogProps) {
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const pendingRef = useRef<TemplateAssetCard[]>([])
  const uploadsRef = useRef<Map<string, AbortController>>(new Map())
  const [pending, setPending] = useState<TemplateAssetCard[]>([])
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({})
  const [dragOver, setDragOver] = useState(false)
  const [previewAssetId, setPreviewAssetId] = useState<string | null>(null)

  const assetsQuery = useQuery({
    ...listQueryOptions(
      "template-assets",
      () => fetchTemplateAssets(templateId!),
      templateId
    ),
    enabled: open && Boolean(templateId),
  })

  const saved = useMemo(
    () => (assetsQuery.data?.data ?? []).map(assetCardFromRecord),
    [assetsQuery.data]
  )
  const cards = useMemo(() => {
    const pendingIds = new Set(pending.map((card) => card.id))
    return [...pending, ...saved.filter((card) => !pendingIds.has(card.id))]
  }, [pending, saved])

  const previewAsset =
    previewAssetId == null
      ? null
      : (cards.find((asset) => asset.id === previewAssetId) ?? null)

  useEffect(() => {
    pendingRef.current = pending
  }, [pending])

  useEffect(() => {
    const uploads = uploadsRef.current
    return () => {
      for (const controller of uploads.values()) {
        controller.abort()
      }
      uploads.clear()
      for (const asset of pendingRef.current) {
        revokeTemplateAssetPreview(asset)
      }
    }
  }, [])

  useEffect(() => {
    if (!previewAssetId) {
      return
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPreviewAssetId(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [previewAssetId])

  function aliasValue(card: TemplateAssetCard): string {
    return aliasDrafts[card.id] ?? card.alias
  }

  async function refreshAssets() {
    await queryClient.invalidateQueries({
      queryKey: listQueryKey("template-assets"),
    })
  }

  function beginUpload(card: TemplateAssetCard) {
    if (!templateId || !card.file || uploadsRef.current.has(card.id)) {
      return
    }
    const controller = new AbortController()
    uploadsRef.current.set(card.id, controller)
    void uploadTemplateAsset({
      file: card.file,
      alias: card.alias,
      templateId,
      signal: controller.signal,
      onProgress: (progress) => {
        setPending((prev) =>
          prev.map((item) =>
            item.id === card.id && item.status === "uploading"
              ? { ...item, progress }
              : item
          )
        )
      },
    })
      .then(async (uploaded) => {
        uploadsRef.current.delete(card.id)
        const latest = pendingRef.current.find((item) => item.id === card.id)
        const alias = latest?.alias.trim()
        if (alias && alias !== uploaded.alias) {
          try {
            await updateTemplateAssetAlias(uploaded.id, alias)
          } catch (error) {
            toast.error(errorMessage(error, "Could not save alias"))
          }
        }
        revokeTemplateAssetPreview(card)
        setPending((prev) => prev.filter((item) => item.id !== card.id))
        setAliasDrafts((prev) => {
          if (!(card.id in prev)) {
            return prev
          }
          const next = { ...prev }
          delete next[card.id]
          return next
        })
        await refreshAssets()
      })
      .catch((error: unknown) => {
        uploadsRef.current.delete(card.id)
        if (error instanceof DOMException && error.name === "AbortError") {
          return
        }
        const message = errorMessage(error, "Could not upload image")
        setPending((prev) =>
          prev.map((item) =>
            item.id === card.id
              ? { ...item, status: "error", progress: 0, error: message }
              : item
          )
        )
        toast.error(`${card.fileName}: ${message}`)
      })
  }

  function addFiles(fileList: FileList | File[] | null | undefined) {
    if (!templateId || !canWrite || !fileList || fileList.length === 0) {
      return
    }

    const next: TemplateAssetCard[] = []
    for (const file of Array.from(fileList)) {
      const error = validateTemplateAssetFile(file)
      if (error) {
        toast.error(`${file.name}: ${error}`)
        continue
      }
      next.push(createUploadingAssetCard(file))
    }

    if (next.length === 0) {
      return
    }

    setPending((prev) => [...next, ...prev])
    for (const asset of next) {
      beginUpload(asset)
    }
  }

  function updateAlias(id: string, alias: string) {
    setAliasDrafts((prev) => ({ ...prev, [id]: alias }))
    setPending((prev) =>
      prev.map((asset) => (asset.id === id ? { ...asset, alias } : asset))
    )
  }

  async function commitAlias(card: TemplateAssetCard) {
    const nextAlias = aliasValue(card).trim()
    if (!nextAlias) {
      toast.error("Alias is required")
      setAliasDrafts((prev) => {
        const next = { ...prev }
        delete next[card.id]
        return next
      })
      return
    }
    if (!isTemplateAssetAlias(nextAlias)) {
      toast.error("Alias must look like brand_logo (letters, numbers, _)")
      return
    }
    if (!card.persisted || nextAlias === card.alias) {
      return
    }
    try {
      await updateTemplateAssetAlias(card.id, nextAlias)
      queryClient.setQueryData<{ data: UploadedTemplateAsset[] }>(
        listQueryKey("template-assets", templateId),
        (current) => {
          if (!current) {
            return current
          }
          return {
            data: current.data.map((item) =>
              item.id === card.id ? { ...item, alias: nextAlias } : item
            ),
          }
        }
      )
      setAliasDrafts((prev) => {
        const next = { ...prev }
        delete next[card.id]
        return next
      })
    } catch (error) {
      toast.error(errorMessage(error, "Could not save alias"))
    }
  }

  async function removeAsset(card: TemplateAssetCard) {
    const controller = uploadsRef.current.get(card.id)
    if (controller) {
      controller.abort()
      uploadsRef.current.delete(card.id)
    }
    if (previewAssetId === card.id) {
      setPreviewAssetId(null)
    }
    if (card.persisted) {
      try {
        await deleteTemplateAsset(card.id)
        await refreshAssets()
        toast.success("Asset deleted")
      } catch (error) {
        toast.error(errorMessage(error, "Could not delete asset"))
      }
      return
    }
    revokeTemplateAssetPreview(card)
    setPending((prev) => prev.filter((item) => item.id !== card.id))
    toast.success("Asset deleted")
  }

  function retryUpload(card: TemplateAssetCard) {
    if (!card.file) {
      return
    }
    const alias = aliasValue(card).trim() || card.alias
    const next = {
      ...card,
      alias,
      status: "uploading" as const,
      progress: 0,
      error: undefined,
    }
    setPending((prev) =>
      prev.map((item) => (item.id === card.id ? next : item))
    )
    beginUpload(next)
  }

  function insertAsset(card: TemplateAssetCard) {
    const markup = templateAssetImgTag(aliasValue(card))
    onInsert(markup)
    toast.success("Inserted asset merge tag into the HTML source")
  }

  const hasAssets = cards.length > 0
  const showLoading = Boolean(templateId) && assetsQuery.isLoading && !hasAssets
  const canAdd = Boolean(templateId) && canWrite

  return (
    <>
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent
          className="flex h-[min(44rem,calc(100dvh-2rem))] max-h-[min(44rem,calc(100dvh-2rem))] w-full max-w-[72rem] min-w-0 flex-col gap-0 overflow-hidden p-0 data-[size=default]:max-w-[72rem] sm:max-w-[72rem] data-[size=default]:sm:max-w-[72rem]"
          size="default"
          data-testid="template-assets-dialog"
        >
          <div className="shrink-0 border-b border-border bg-surface px-8 pt-7 pb-6">
            <div className="flex items-start justify-between gap-4">
              <AlertDialogHeader className="place-items-start gap-2 text-left">
                <AlertDialogTitle className="text-xl leading-snug font-semibold tracking-tight text-fg">
                  Assets
                </AlertDialogTitle>
                <AlertDialogDescription className="max-w-2xl text-sm leading-relaxed text-fg-muted">
                  {templateId
                    ? `Upload PNG or JPG images up to ${formatAssetBytes(TEMPLATE_ASSET_MAX_BYTES)} each. Use aliases like {{brand_logo}} in src or href — Insert writes that tag for you.`
                    : "Save this template before uploading images. Assets are stored on the template so the same URL is available when you edit it again and when the email is sent."}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {hasAssets && canAdd ? (
                <button
                  type="button"
                  className={cn(templatesOutlineControl(), "shrink-0")}
                  onClick={() => inputRef.current?.click()}
                  data-testid="template-assets-add"
                >
                  Add
                </button>
              ) : null}
            </div>
            <input
              ref={inputRef}
              type="file"
              accept={TEMPLATE_ASSET_ACCEPT}
              multiple
              className="sr-only"
              data-testid="template-assets-input"
              disabled={!canAdd}
              onChange={(event) => {
                addFiles(event.target.files)
                event.target.value = ""
              }}
            />
          </div>

          <div
            className="flex min-h-0 flex-1 flex-col overflow-y-auto px-8 py-8"
            onDragOver={(event) => {
              if (!canAdd) {
                return
              }
              event.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              if (!canAdd) {
                return
              }
              event.preventDefault()
              setDragOver(false)
              addFiles(event.dataTransfer.files)
            }}
          >
            {showLoading ? (
              <p
                className="text-sm text-fg-muted"
                data-testid="template-assets-loading"
              >
                Loading assets…
              </p>
            ) : assetsQuery.isError && !hasAssets ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                <p className="text-sm text-fg-muted">
                  {errorMessage(assetsQuery.error, "Could not load assets")}
                </p>
                <button
                  type="button"
                  className={templatesOutlineControl()}
                  onClick={() => {
                    void assetsQuery.refetch()
                  }}
                >
                  Try again
                </button>
              </div>
            ) : hasAssets ? (
              <ul
                className="flex min-h-0 flex-1 flex-col gap-3"
                data-testid="template-assets-list"
              >
                {cards.map((asset) => (
                  <li
                    key={asset.id}
                    className="rounded-xl border border-border bg-surface shadow-sm"
                    data-testid="template-assets-item"
                  >
                    <div className="flex items-start gap-3 px-3.5 py-3">
                      {asset.status === "ready" ? (
                        <button
                          type="button"
                          className="size-12 shrink-0 overflow-hidden rounded-lg border border-border bg-surface-2 ring-offset-2 transition-[opacity,box-shadow] outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                          onClick={() => setPreviewAssetId(asset.id)}
                          aria-label={`Preview ${asset.fileName}`}
                          data-testid="template-assets-thumbnail"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- stored or local preview URL */}
                          <img
                            src={asset.previewUrl}
                            alt=""
                            className="size-full object-cover"
                          />
                        </button>
                      ) : (
                        <div
                          className="size-12 shrink-0 overflow-hidden rounded-lg border border-border bg-surface-2"
                          data-testid="template-assets-thumbnail"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- stored or local preview URL */}
                          <img
                            src={asset.previewUrl}
                            alt=""
                            className="size-full object-cover opacity-60"
                          />
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p
                              className="truncate text-[13px] font-semibold tracking-tight text-fg"
                              title={asset.fileName}
                            >
                              {asset.fileName}
                            </p>
                            <p className="mt-0.5 text-[11px] leading-none text-fg-muted">
                              {formatAssetBytes(asset.sizeBytes)}
                              {asset.status === "uploading"
                                ? ` · Uploading ${asset.progress}%`
                                : null}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {asset.status === "error" && asset.file ? (
                              <button
                                type="button"
                                className={templatesOutlineControl(
                                  "h-7 px-2.5"
                                )}
                                onClick={() => retryUpload(asset)}
                                data-testid="template-assets-retry"
                              >
                                Retry
                              </button>
                            ) : null}
                            {canWrite ? (
                              <button
                                type="button"
                                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-destructive/10 hover:text-destructive"
                                aria-label={`Delete ${asset.fileName}`}
                                onClick={() => {
                                  void removeAsset(asset)
                                }}
                                data-testid="template-assets-remove"
                              >
                                <Trash2
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              </button>
                            ) : null}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)]">
                          <label className="min-w-0 space-y-1">
                            <span className="block text-[11px] font-medium tracking-wide text-fg-muted uppercase">
                              Alias
                            </span>
                            <input
                              value={aliasValue(asset)}
                              disabled={!canWrite || asset.status === "error"}
                              onChange={(event) =>
                                updateAlias(asset.id, event.target.value)
                              }
                              onBlur={() => {
                                void commitAlias(asset)
                              }}
                              placeholder="brand_logo"
                              spellCheck={false}
                              className="h-9 w-full rounded-md border border-border bg-surface-2/60 px-2.5 font-mono text-[13px] text-fg transition-colors outline-none placeholder:text-fg-muted focus-visible:border-border-strong focus-visible:bg-surface focus-visible:shadow-[0_0_0_3px_var(--ring)] disabled:opacity-60"
                              data-testid="template-assets-alias"
                            />
                          </label>

                          <div className="min-w-0 space-y-1">
                            <span className="block text-[11px] font-medium tracking-wide text-fg-muted uppercase">
                              URL
                            </span>
                            <div className="flex h-9 min-w-0 items-center gap-1 rounded-md border border-border bg-surface-2/60 px-1.5">
                              <p
                                className="min-w-0 flex-1 truncate px-1 font-mono text-[11px] text-fg-muted"
                                title={
                                  asset.status === "ready"
                                    ? asset.url
                                    : asset.status === "error"
                                      ? asset.error
                                      : "Upload in progress"
                                }
                                data-testid="template-assets-url"
                              >
                                {asset.status === "ready"
                                  ? asset.url
                                  : asset.status === "error"
                                    ? "Upload failed"
                                    : "Uploading…"}
                              </p>
                              {asset.status === "ready" ? (
                                <CopyButton
                                  value={asset.url}
                                  label="asset URL"
                                  testId="template-assets-copy"
                                />
                              ) : null}
                              {asset.status === "ready" && canWrite ? (
                                <button
                                  type="button"
                                  className={templatesOutlineControl(
                                    "h-7 px-2.5"
                                  )}
                                  onClick={() => insertAsset(asset)}
                                  data-testid="template-assets-insert"
                                >
                                  Insert
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        {asset.status === "uploading" ? (
                          <div
                            className="h-1 overflow-hidden rounded-full bg-surface-2"
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={asset.progress}
                            data-testid="template-assets-progress"
                          >
                            <div
                              className="h-full rounded-full bg-info transition-[width] duration-150"
                              style={{ width: `${asset.progress}%` }}
                            />
                          </div>
                        ) : null}
                        {asset.status === "error" && asset.error ? (
                          <p
                            className="text-[12px] leading-snug text-err"
                            data-testid="template-assets-error"
                          >
                            {asset.error}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div
                className={cn(
                  "flex min-h-0 flex-1 flex-col items-center justify-center rounded-xl border border-dashed px-8 py-16 text-center transition-colors",
                  dragOver && canAdd
                    ? "border-info bg-info/5"
                    : "border-border bg-surface-2/40"
                )}
                data-testid="template-assets-dropzone"
              >
                <span className="inline-flex size-12 items-center justify-center rounded-full bg-info/10 text-info">
                  <Upload className="size-5" strokeWidth={1.75} aria-hidden />
                </span>
                <p className="mt-4 text-base font-semibold tracking-tight text-fg">
                  {templateId ? "Drop images here" : "Save the template first"}
                </p>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-fg-muted">
                  {templateId
                    ? `PNG or JPG only. Maximum ${formatAssetBytes(TEMPLATE_ASSET_MAX_BYTES)} per file.`
                    : "Images upload to this template after the first save, so the URL stays with the draft."}
                </p>
                {canAdd ? (
                  <button
                    type="button"
                    className={cn(templatesOutlineControl(), "mt-5")}
                    onClick={() => inputRef.current?.click()}
                    data-testid="template-assets-choose"
                  >
                    Choose files
                  </button>
                ) : null}
              </div>
            )}
          </div>

          <AlertDialogFooter className="m-0 shrink-0 gap-2 rounded-none border-t border-border bg-surface-2 px-8 py-4 group-data-[size=default]/alert-dialog-content:flex sm:justify-end">
            <AlertDialogCancel
              className={templatesOutlineControl()}
              data-testid="template-assets-close"
            >
              Close
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {previewAsset && previewAsset.status === "ready" ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-fg/80 p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewAsset.fileName}`}
          data-testid="template-assets-fullscreen"
          onClick={() => setPreviewAssetId(null)}
        >
          <button
            type="button"
            className="absolute top-5 right-5 inline-flex size-10 items-center justify-center rounded-full bg-bg/90 text-fg shadow-sm outline-none hover:bg-bg focus-visible:shadow-[0_0_0_3px_var(--ring)]"
            aria-label="Close preview"
            onClick={() => setPreviewAssetId(null)}
            data-testid="template-assets-fullscreen-close"
          >
            <X className="size-5" strokeWidth={1.75} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element -- stored preview URL */}
          <img
            src={previewAsset.previewUrl}
            alt={previewAsset.fileName}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      ) : null}
    </>
  )
}
