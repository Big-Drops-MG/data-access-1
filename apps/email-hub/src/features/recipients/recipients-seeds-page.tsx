"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Upload } from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { EtDateTime } from "@/components/app/et-datetime"
import { InlineErrorCard } from "@/components/app/inline-error-card"
import { PageHeader } from "@/components/app/page-header"
import {
  fetchSeedAccounts,
  importSeedAccountsJson,
} from "@/features/recipients/api"
import { RecipientsTabs } from "@/features/recipients/recipients-tabs"
import { recipientsOutlineControl } from "@/features/recipients/recipients-ui"
import { isApiError } from "@/lib/api-client"
import { listQueryKey } from "@/lib/query-keys"
import { cn } from "@workspace/ui/lib/utils"

type RecipientsSeedsPageProps = {
  canImport?: boolean
}

export function RecipientsSeedsPage({
  canImport = false,
}: RecipientsSeedsPageProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const queryClient = useQueryClient()
  const [dragOver, setDragOver] = useState(false)

  const seedsQuery = useQuery({
    queryKey: listQueryKey("seeds"),
    queryFn: fetchSeedAccounts,
  })
  const seeds = seedsQuery.data?.data ?? []

  const importMutation = useMutation({
    mutationFn: (file: File) => importSeedAccountsJson(file),
    onSuccess: async (result) => {
      toast.success(
        `Imported ${result.upserted} seed account${result.upserted === 1 ? "" : "s"}`
      )
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("seeds"),
      })
    },
    onError: (error) => {
      toast.error(
        isApiError(error) ? error.message : "Could not import seed accounts"
      )
    },
  })

  function takeFile(file: File | undefined | null) {
    if (!file || !canImport || importMutation.isPending) {
      return
    }
    importMutation.mutate(file)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recipients"
        description="Seed inboxes used for placement checks. Credentials stay encrypted."
      />
      <RecipientsTabs active="seeds" />

      {!canImport ? (
        <InlineErrorCard message="Operator access is required to import seed accounts." />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-xl border border-border bg-surface p-5">
          <h2 className="text-sm font-semibold text-fg">Upload seed JSON</h2>
          <div
            className={cn(
              "mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-12 text-center transition-colors",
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
            data-testid="recipients-seeds-dropzone"
          >
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-info/10 text-info">
              <Upload className="size-5" strokeWidth={1.75} aria-hidden />
            </span>
            <p className="mt-4 text-sm font-semibold text-fg">
              Drop a JSON file here
            </p>
            <p className="mt-1 max-w-sm text-[13px] text-fg-muted">
              Same format as{" "}
              <code className="text-[12px]">
                packages/shared/seed/seed-accounts.example.json
              </code>
              . Required per account: provider, address, host, password. Up to 1
              MB.
            </p>
            <button
              type="button"
              className={cn(recipientsOutlineControl, "mt-5")}
              disabled={!canImport || importMutation.isPending}
              onClick={() => inputRef.current?.click()}
              data-testid="recipients-seeds-choose"
            >
              Choose file
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              data-testid="recipients-seeds-input"
              onChange={(event) => {
                takeFile(event.target.files?.[0])
                event.target.value = ""
              }}
            />
          </div>

          {importMutation.isPending ? (
            <p className="mt-4 text-[13px] text-fg-muted">Importing…</p>
          ) : null}

          {importMutation.isError ? (
            <div className="mt-4" data-testid="recipients-seeds-error">
              <InlineErrorCard
                message={
                  isApiError(importMutation.error)
                    ? importMutation.error.message
                    : "Could not import seed accounts"
                }
              />
            </div>
          ) : null}
        </section>

        <section className="rounded-xl border border-border bg-surface p-5">
          <h2 className="text-sm font-semibold text-fg">Loaded seeds</h2>
          <p className="mt-1 text-[13px] text-fg-muted">
            Passwords are encrypted at rest and are never shown here.
          </p>

          {seedsQuery.isError ? (
            <div className="mt-4">
              <InlineErrorCard
                message={
                  isApiError(seedsQuery.error)
                    ? seedsQuery.error.message
                    : "Could not load seed accounts."
                }
              />
            </div>
          ) : null}

          {seedsQuery.isLoading ? (
            <p className="mt-4 text-[13px] text-fg-muted">Loading…</p>
          ) : seeds.length === 0 ? (
            <p
              className="mt-4 text-[13px] text-fg-muted"
              data-testid="recipients-seeds-empty"
            >
              No seed accounts yet.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border text-caption font-medium tracking-wide text-fg-muted uppercase">
                    <th className="pr-3 pb-2 font-medium">Address</th>
                    <th className="pr-3 pb-2 font-medium">Provider</th>
                    <th className="pr-3 pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium">Last checked</th>
                  </tr>
                </thead>
                <tbody>
                  {seeds.map((seed) => (
                    <tr
                      key={seed.id}
                      className="border-b border-border/70 last:border-0"
                      data-testid="recipients-seeds-row"
                    >
                      <td className="py-2.5 pr-3 font-medium text-fg">
                        {seed.address}
                      </td>
                      <td className="py-2.5 pr-3 text-fg-muted capitalize">
                        {seed.provider}
                      </td>
                      <td className="py-2.5 pr-3 text-fg capitalize">
                        {seed.status}
                      </td>
                      <td className="py-2.5 text-fg-muted">
                        {seed.last_checked_at ? (
                          <EtDateTime value={seed.last_checked_at} />
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
