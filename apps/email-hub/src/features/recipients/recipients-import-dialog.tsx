"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Upload } from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"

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

import { InlineErrorCard } from "@/components/app/inline-error-card"
import {
  importRecipientsCsv,
  importSeedAccountsJson,
} from "@/features/recipients/api"
import { recipientsOutlineControl } from "@/features/recipients/recipients-ui"
import { isApiError } from "@/lib/api-client"
import { detailQueryKey, listQueryKey } from "@/lib/query-keys"

type ImportTarget = "leads" | "seeds"

type RecipientsImportDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  canImport: boolean
}

function formatError(error: unknown, fallback: string): string {
  if (!isApiError(error)) {
    return fallback
  }
  return [error.message, ...error.details.map((detail) => detail.message)]
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index)
    .join(" ")
}

export function RecipientsImportDialog({
  open,
  onOpenChange,
  canImport,
}: RecipientsImportDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const queryClient = useQueryClient()
  const [target, setTarget] = useState<ImportTarget>("leads")
  const [dragOver, setDragOver] = useState(false)

  const leadsMutation = useMutation({
    mutationFn: (file: File) => importRecipientsCsv(file),
    onSuccess: async () => {
      toast.success("Leads CSV queued for import")
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: detailQueryKey("recipients-import", "latest"),
        }),
        queryClient.invalidateQueries({
          queryKey: listQueryKey("recipients"),
        }),
      ])
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(
        isApiError(error) ? error.message : "Could not upload leads CSV"
      )
    },
  })

  const seedsMutation = useMutation({
    mutationFn: (file: File) => importSeedAccountsJson(file),
    onSuccess: async (result) => {
      toast.success(
        `Imported ${result.upserted} seed account${result.upserted === 1 ? "" : "s"}`
      )
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("seeds"),
      })
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(
        isApiError(error) ? error.message : "Could not import seed accounts"
      )
    },
  })

  const isPending = leadsMutation.isPending || seedsMutation.isPending
  const activeError =
    target === "leads" ? leadsMutation.error : seedsMutation.error

  function handleTargetChange(next: ImportTarget) {
    if (isPending || next === target) {
      return
    }
    leadsMutation.reset()
    seedsMutation.reset()
    setTarget(next)
  }

  function takeFile(file: File | undefined | null) {
    if (!file || !canImport || isPending) {
      return
    }
    if (target === "leads") {
      leadsMutation.mutate(file)
    } else {
      seedsMutation.mutate(file)
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setDragOver(false)
          leadsMutation.reset()
          seedsMutation.reset()
        }
        onOpenChange(next)
      }}
    >
      <AlertDialogContent
        className="max-w-[32rem] gap-0 overflow-hidden p-0 data-[size=default]:max-w-[32rem] sm:max-w-[32rem] data-[size=default]:sm:max-w-[32rem]"
        size="default"
        data-testid="recipients-import-dialog"
      >
        <div className="space-y-4 px-6 pt-6 pb-5">
          <AlertDialogHeader className="place-items-start gap-1 text-left">
            <AlertDialogTitle className="text-lg leading-snug font-semibold tracking-tight text-fg">
              Import recipients
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted">
              Choose whether to import leads or seed accounts.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <fieldset className="grid grid-cols-2 gap-2" disabled={isPending}>
            <legend className="sr-only">Import type</legend>
            <button
              type="button"
              aria-pressed={target === "leads"}
              onClick={() => handleTargetChange("leads")}
              data-testid="recipients-import-type-leads"
              className={cn(
                "rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--ring)]",
                target === "leads"
                  ? "border-primary bg-primary/10 text-fg"
                  : "border-border bg-surface text-fg-muted hover:bg-surface-2 hover:text-fg"
              )}
            >
              <span className="block text-sm font-medium text-fg">Leads</span>
              <span className="block text-caption text-fg-muted">
                CSV recipient list
              </span>
            </button>
            <button
              type="button"
              aria-pressed={target === "seeds"}
              onClick={() => handleTargetChange("seeds")}
              data-testid="recipients-import-type-seeds"
              className={cn(
                "rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--ring)]",
                target === "seeds"
                  ? "border-primary bg-primary/10 text-fg"
                  : "border-border bg-surface text-fg-muted hover:bg-surface-2 hover:text-fg"
              )}
            >
              <span className="block text-sm font-medium text-fg">Seeds</span>
              <span className="block text-caption text-fg-muted">
                JSON seed accounts
              </span>
            </button>
          </fieldset>

          {!canImport ? (
            <InlineErrorCard message="Operator access is required to import leads or seed accounts." />
          ) : null}

          <div
            className={cn(
              "flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors",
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
              takeFile(event.dataTransfer.files?.[0])
            }}
            data-testid="recipients-import-dropzone"
          >
            <span className="inline-flex size-11 items-center justify-center rounded-full bg-info/10 text-info">
              <Upload className="size-5" strokeWidth={1.75} aria-hidden />
            </span>
            <p className="mt-3 text-body font-semibold tracking-tight text-fg">
              {target === "leads"
                ? "Drop a leads CSV file here"
                : "Drop a seeds JSON file here"}
            </p>
            <p className="mt-1 max-w-sm text-[13px] text-fg-muted">
              {target === "leads"
                ? "CSV only. Required: email. Optional: first_name, offer_id, external_user_id. Up to 50 MB."
                : "JSON only. Required per account: provider, address, host, password. Up to 1 MB."}
            </p>
            <button
              type="button"
              className={cn(recipientsOutlineControl, "mt-4")}
              disabled={!canImport || isPending}
              onClick={() => inputRef.current?.click()}
              data-testid="recipients-import-choose"
            >
              {isPending ? "Uploading…" : "Choose file"}
            </button>
            <input
              ref={inputRef}
              type="file"
              accept={
                target === "leads" ? ".csv,text/csv" : ".json,application/json"
              }
              className="sr-only"
              data-testid="recipients-import-input"
              onChange={(event) => {
                takeFile(event.target.files?.[0])
                event.target.value = ""
              }}
            />
          </div>

          {activeError ? (
            <div data-testid="recipients-import-error">
              <InlineErrorCard
                title="Upload rejected"
                message={formatError(
                  activeError,
                  target === "leads"
                    ? "Could not upload leads CSV"
                    : "Could not import seed accounts"
                )}
                requestId={
                  isApiError(activeError) ? activeError.requestId : null
                }
              />
            </div>
          ) : null}
        </div>

        <AlertDialogFooter
          className={cn(
            "m-0 rounded-none border-t border-border bg-surface-2 px-6 py-4 sm:justify-end",
            "group-data-[size=default]/alert-dialog-content:flex"
          )}
        >
          <AlertDialogCancel
            className={cn(
              recipientsOutlineControl,
              "h-9 rounded-lg shadow-none"
            )}
            disabled={isPending}
          >
            Close
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
