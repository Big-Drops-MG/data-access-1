"use client"

import { Trash2, Upload, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { CopyButton } from "@/components/app/copy-button"
import {
  createTemplateAssetItem,
  formatAssetBytes,
  markTemplateAssetReady,
  revokeTemplateAssetPreview,
  TEMPLATE_ASSET_ACCEPT,
  TEMPLATE_ASSET_MAX_BYTES,
  type TemplateAssetItem,
  validateTemplateAssetFile,
} from "@/features/templates/template-assets"
import { templatesOutlineControl } from "@/features/templates/templates-ui"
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
}

export function TemplateAssetsDialog({
  open,
  onOpenChange,
}: TemplateAssetsDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const assetsRef = useRef<TemplateAssetItem[]>([])
  const uploadTimersRef = useRef<Map<string, number>>(new Map())
  const [assets, setAssets] = useState<TemplateAssetItem[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [previewAssetId, setPreviewAssetId] = useState<string | null>(null)

  const previewAsset =
    previewAssetId == null
      ? null
      : (assets.find((asset) => asset.id === previewAssetId) ?? null)

  useEffect(() => {
    assetsRef.current = assets
  }, [assets])

  useEffect(() => {
    const timers = uploadTimersRef.current
    return () => {
      for (const timer of timers.values()) {
        window.clearInterval(timer)
      }
      timers.clear()
      for (const asset of assetsRef.current) {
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

  function startSimulatedUpload(assetId: string) {
    const existing = uploadTimersRef.current.get(assetId)
    if (existing != null) {
      window.clearInterval(existing)
    }

    const timer = window.setInterval(() => {
      setAssets((prev) => {
        const current = prev.find((asset) => asset.id === assetId)
        if (!current || current.status !== "uploading") {
          window.clearInterval(timer)
          uploadTimersRef.current.delete(assetId)
          return prev
        }

        const nextProgress = Math.min(current.progress + 18, 100)
        if (nextProgress >= 100) {
          window.clearInterval(timer)
          uploadTimersRef.current.delete(assetId)
          return prev.map((asset) =>
            asset.id === assetId ? markTemplateAssetReady(asset) : asset
          )
        }

        return prev.map((asset) =>
          asset.id === assetId ? { ...asset, progress: nextProgress } : asset
        )
      })
    }, 120)

    uploadTimersRef.current.set(assetId, timer)
  }

  function addFiles(fileList: FileList | File[] | null | undefined) {
    if (!fileList || fileList.length === 0) {
      return
    }

    const next: TemplateAssetItem[] = []
    for (const file of Array.from(fileList)) {
      const error = validateTemplateAssetFile(file)
      if (error) {
        toast.error(`${file.name}: ${error}`)
        continue
      }
      next.push(createTemplateAssetItem(file))
    }

    if (next.length === 0) {
      return
    }

    setAssets((prev) => [...next, ...prev])
    for (const asset of next) {
      startSimulatedUpload(asset.id)
    }
  }

  function updateAlias(id: string, alias: string) {
    setAssets((prev) =>
      prev.map((asset) => (asset.id === id ? { ...asset, alias } : asset))
    )
  }

  function removeAsset(id: string) {
    const timer = uploadTimersRef.current.get(id)
    if (timer != null) {
      window.clearInterval(timer)
      uploadTimersRef.current.delete(id)
    }
    if (previewAssetId === id) {
      setPreviewAssetId(null)
    }
    setAssets((prev) => {
      const target = prev.find((asset) => asset.id === id)
      if (target) {
        revokeTemplateAssetPreview(target)
      }
      return prev.filter((asset) => asset.id !== id)
    })
    toast.success("Asset deleted")
  }

  const hasAssets = assets.length > 0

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
                  Upload PNG or JPG images up to{" "}
                  {formatAssetBytes(TEMPLATE_ASSET_MAX_BYTES)} each. Use them in
                  your email content when you are ready.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {hasAssets ? (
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
              onChange={(event) => {
                addFiles(event.target.files)
                event.target.value = ""
              }}
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-8 py-8">
            {hasAssets ? (
              <ul
                className="flex min-h-0 flex-1 flex-col gap-3"
                data-testid="template-assets-list"
              >
                {assets.map((asset) => (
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
                          aria-label={`Preview ${asset.file.name}`}
                          data-testid="template-assets-thumbnail"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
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
                          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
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
                              title={asset.file.name}
                            >
                              {asset.file.name}
                            </p>
                            <p className="mt-0.5 text-[11px] leading-none text-fg-muted">
                              {formatAssetBytes(asset.file.size)}
                              {asset.status === "uploading"
                                ? ` · Uploading ${asset.progress}%`
                                : null}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Delete ${asset.file.name}`}
                            onClick={() => removeAsset(asset.id)}
                            data-testid="template-assets-remove"
                          >
                            <Trash2 className="size-3.5" strokeWidth={1.75} />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)]">
                          <label className="min-w-0 space-y-1">
                            <span className="block text-[11px] font-medium tracking-wide text-fg-muted uppercase">
                              Alias
                            </span>
                            <input
                              value={asset.alias}
                              onChange={(event) =>
                                updateAlias(asset.id, event.target.value)
                              }
                              className="h-9 w-full rounded-md border border-border bg-surface-2/60 px-2.5 text-[13px] text-fg transition-colors outline-none placeholder:text-fg-muted focus-visible:border-border-strong focus-visible:bg-surface focus-visible:shadow-[0_0_0_3px_var(--ring)]"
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
                                    : "Upload in progress"
                                }
                                data-testid="template-assets-url"
                              >
                                {asset.status === "ready"
                                  ? asset.url
                                  : "Uploading…"}
                              </p>
                              {asset.status === "ready" ? (
                                <CopyButton
                                  value={asset.url}
                                  label="asset URL"
                                  testId="template-assets-copy"
                                />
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
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div
                className={cn(
                  "flex min-h-0 flex-1 flex-col items-center justify-center rounded-xl border border-dashed px-8 py-16 text-center transition-colors",
                  dragOver
                    ? "border-info bg-info/5"
                    : "border-border bg-surface-2/40"
                )}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragOver(false)
                  addFiles(event.dataTransfer.files)
                }}
                data-testid="template-assets-dropzone"
              >
                <span className="inline-flex size-12 items-center justify-center rounded-full bg-info/10 text-info">
                  <Upload className="size-5" strokeWidth={1.75} aria-hidden />
                </span>
                <p className="mt-4 text-base font-semibold tracking-tight text-fg">
                  Drop images here
                </p>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-fg-muted">
                  PNG or JPG only. Maximum{" "}
                  {formatAssetBytes(TEMPLATE_ASSET_MAX_BYTES)} per file.
                </p>
                <button
                  type="button"
                  className={cn(templatesOutlineControl(), "mt-5")}
                  onClick={() => inputRef.current?.click()}
                  data-testid="template-assets-choose"
                >
                  Choose files
                </button>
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
          aria-label={`Preview ${previewAsset.file.name}`}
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
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
          <img
            src={previewAsset.previewUrl}
            alt={previewAsset.file.name}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      ) : null}
    </>
  )
}
