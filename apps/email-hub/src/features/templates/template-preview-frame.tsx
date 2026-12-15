"use client"

import { useEffect, useState } from "react"

import { inlineTemplateAssetImages } from "@/features/templates/template-preview-images"
import { cn } from "@workspace/ui/lib/utils"

type PreviewViewport = "desktop" | "mobile"

type TemplatePreviewFrameProps = {
  html: string | null
  isLoading?: boolean
  className?: string
}

function wrapPreviewDocument(html: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_blank" rel="noopener noreferrer"><style>body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:#fff;color:#111;}.eh-preview-shell{max-width:640px;margin:0 auto;}img{max-width:100%;height:auto;}</style></head><body><div class="eh-preview-shell">${html}</div></body></html>`
}

async function readAssetDataUrl(url: string): Promise<string | null> {
  const response = await fetch(url)
  if (!response.ok) {
    return null
  }
  const blob = await response.blob()
  if (!blob.type.startsWith("image/")) {
    return null
  }
  return await new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : null)
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(blob)
  })
}

/**
 * Sandboxed iframe preview: no allow-scripts, no allow-same-origin (SD#14.5).
 * srcDoc only — the document cannot reach parent origin or run scripts.
 */
export function TemplatePreviewFrame({
  html,
  isLoading = false,
  className,
}: TemplatePreviewFrameProps) {
  const [viewport, setViewport] = useState<PreviewViewport>("desktop")
  const [inlined, setInlined] = useState<{
    source: string
    html: string
  } | null>(null)

  useEffect(() => {
    if (!html) {
      return
    }
    let cancelled = false
    void inlineTemplateAssetImages(
      html,
      window.location.origin,
      readAssetDataUrl
    )
      .then((next) => {
        if (!cancelled) {
          setInlined({ source: html, html: next })
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [html])

  const previewHtml =
    html == null ? null : inlined?.source === html ? inlined.html : html
  const srcDoc = previewHtml == null ? null : wrapPreviewDocument(previewHtml)

  return (
    <section
      className={cn(
        "flex h-[calc(100vh-14rem)] min-h-[28rem] flex-col overflow-hidden rounded-xl border border-border bg-surface",
        className
      )}
      aria-label="Email preview"
      data-testid="template-preview"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <p className="text-sm font-semibold tracking-tight text-fg">
          Sandboxed preview
        </p>
        <div
          className="inline-flex rounded-full border border-border p-0.5"
          role="group"
          aria-label="Preview viewport"
        >
          {(["desktop", "mobile"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setViewport(option)}
              className={cn(
                "rounded-full px-2.5 py-1 text-[12px] font-medium capitalize transition-colors",
                viewport === option
                  ? "bg-fg text-bg"
                  : "text-fg-muted hover:text-fg"
              )}
              data-testid={`template-preview-${option}`}
            >
              {option}
            </button>
          ))}
        </div>
      </header>
      <div className="flex min-h-0 flex-1 justify-center bg-surface-2 p-5">
        {isLoading ? (
          <div
            className="h-48 w-full max-w-xl animate-pulse rounded-lg bg-surface"
            aria-hidden
          />
        ) : srcDoc ? (
          <iframe
            key={srcDoc.length}
            title="Email preview"
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            className={cn(
              "h-full max-w-[640px] border-0 bg-white shadow-sm",
              viewport === "mobile" ? "w-[375px]" : "w-full"
            )}
            data-testid="template-preview-frame"
          />
        ) : (
          <p
            className="self-center px-4 text-center text-sm leading-relaxed text-fg-muted"
            data-testid="template-preview-empty"
          >
            Your email preview will appear here.
          </p>
        )}
      </div>
    </section>
  )
}
