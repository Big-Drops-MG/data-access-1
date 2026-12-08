"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { RefreshCw, Upload } from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { EtDateTime } from "@/components/app/et-datetime"
import { InlineErrorCard } from "@/components/app/inline-error-card"
import { PageHeader } from "@/components/app/page-header"
import {
  fetchDigitalBulldogsSeedList,
  fetchDigitalBulldogsSyncStatus,
  fetchSeedAccounts,
  importSeedAccountsJson,
  refreshDigitalBulldogsSeeds,
  type DigitalBulldogsSeedListItem,
} from "@/features/recipients/api"
import { RecipientsTabs } from "@/features/recipients/recipients-tabs"
import { recipientsOutlineControl } from "@/features/recipients/recipients-ui"
import { isApiError } from "@/lib/api-client"
import { listQueryKey } from "@/lib/query-keys"
import { cn } from "@workspace/ui/lib/utils"

type RecipientsSeedsPageProps = {
  canImport?: boolean
}

function formatSeedName(row: DigitalBulldogsSeedListItem): string {
  const parts = [row.first_name, row.last_name].filter((part): part is string =>
    Boolean(part?.trim())
  )
  return parts.length > 0 ? parts.join(" ") : "—"
}

export function RecipientsSeedsPage({
  canImport = false,
}: RecipientsSeedsPageProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const queryClient = useQueryClient()
  const [dragOver, setDragOver] = useState(false)
  const [seedPage, setSeedPage] = useState<{
    syncedAt: number
    extraRows: DigitalBulldogsSeedListItem[]
    cursor: string | null
  }>({ syncedAt: 0, extraRows: [], cursor: null })

  const seedsQuery = useQuery({
    queryKey: listQueryKey("seeds"),
    queryFn: fetchSeedAccounts,
  })
  const seeds = seedsQuery.data?.data ?? []

  const digitalBulldogsQuery = useQuery({
    queryKey: listQueryKey("digital-bulldogs-sync"),
    queryFn: fetchDigitalBulldogsSyncStatus,
  })

  const digitalBulldogsListQuery = useQuery({
    queryKey: listQueryKey("digital-bulldogs-seeds"),
    queryFn: () => fetchDigitalBulldogsSeedList({ limit: 50 }),
  })

  const listData = digitalBulldogsListQuery.data
  const listUpdatedAt = digitalBulldogsListQuery.dataUpdatedAt
  if (listData && seedPage.syncedAt !== listUpdatedAt) {
    setSeedPage({
      syncedAt: listUpdatedAt,
      extraRows: [],
      cursor: listData.next_cursor,
    })
  }

  const seedRows = [...(listData?.data ?? []), ...seedPage.extraRows]
  const seedCursor =
    seedPage.syncedAt === listUpdatedAt
      ? seedPage.cursor
      : (listData?.next_cursor ?? null)
  const seedTotals = {
    total: listData?.total ?? 0,
    active: listData?.active ?? 0,
    bounced: listData?.bounced ?? 0,
  }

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

  const digitalBulldogsMutation = useMutation({
    mutationFn: refreshDigitalBulldogsSeeds,
    onSuccess: async () => {
      toast.success("Digital Bulldogs seed sync queued")
      await queryClient.invalidateQueries({
        queryKey: listQueryKey("digital-bulldogs-sync"),
      })
      window.setTimeout(() => {
        void queryClient.invalidateQueries({
          queryKey: listQueryKey("digital-bulldogs-seeds"),
        })
      }, 3000)
    },
    onError: (error) => {
      toast.error(
        isApiError(error)
          ? error.message
          : "Could not refresh Digital Bulldogs seeds"
      )
    },
  })

  const loadMoreMutation = useMutation({
    mutationFn: () =>
      fetchDigitalBulldogsSeedList({
        limit: 50,
        cursor: seedCursor,
      }),
    onSuccess: (result) => {
      setSeedPage((prev) => ({
        ...prev,
        extraRows: [...prev.extraRows, ...result.data],
        cursor: result.next_cursor,
      }))
    },
    onError: (error) => {
      toast.error(
        isApiError(error)
          ? error.message
          : "Could not load more Digital Bulldogs seeds"
      )
    },
  })

  function takeFile(file: File | undefined | null) {
    if (!file || !canImport || importMutation.isPending) {
      return
    }
    importMutation.mutate(file)
  }

  const digitalBulldogs = digitalBulldogsQuery.data
  const lastSuccess = digitalBulldogs?.sync?.last_success_at ?? null
  const syncStatus = digitalBulldogs?.sync?.status ?? null
  const listLoading =
    digitalBulldogsListQuery.isLoading && seedRows.length === 0

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recipients"
        description="IMAP placement inboxes and vendor engagement seed sync."
      />
      <RecipientsTabs active="seeds" />

      <section
        className="rounded-xl border border-border bg-surface p-5"
        data-testid="recipients-digital-bulldogs"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-fg">Digital Bulldogs</h2>
            <p className="mt-1 text-[13px] text-fg-muted">
              Engagement seed addresses synced into Recipients every 24 hours.
              Soft removals keep history (no wipe-and-recreate).
            </p>
          </div>
          <button
            type="button"
            className={cn(
              recipientsOutlineControl,
              "inline-flex items-center gap-2"
            )}
            disabled={
              !canImport ||
              digitalBulldogsMutation.isPending ||
              digitalBulldogs?.configured === false
            }
            onClick={() => digitalBulldogsMutation.mutate()}
            data-testid="recipients-digital-bulldogs-refresh"
          >
            <RefreshCw
              className={cn(
                "size-4",
                digitalBulldogsMutation.isPending && "animate-spin"
              )}
              aria-hidden
            />
            Refresh Digital Bulldogs
          </button>
        </div>
        <dl className="mt-4 grid gap-3 text-[13px] sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <dt className="text-fg-muted">Configured</dt>
            <dd className="mt-0.5 font-medium text-fg">
              {digitalBulldogsQuery.isLoading
                ? "…"
                : digitalBulldogs?.configured
                  ? "Yes"
                  : "No"}
            </dd>
          </div>
          <div>
            <dt className="text-fg-muted">Last sync</dt>
            <dd className="mt-0.5 font-medium text-fg">
              {lastSuccess ? <EtDateTime value={lastSuccess} /> : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-fg-muted">Status</dt>
            <dd className="mt-0.5 font-medium text-fg capitalize">
              {syncStatus ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-fg-muted">Active seeds</dt>
            <dd className="mt-0.5 font-medium text-fg">
              {listLoading ? "…" : seedTotals.active.toLocaleString()}
            </dd>
          </div>
          <div>
            <dt className="text-fg-muted">Total tracked</dt>
            <dd className="mt-0.5 font-medium text-fg">
              {listLoading ? "…" : seedTotals.total.toLocaleString()}
            </dd>
          </div>
        </dl>
        {digitalBulldogsQuery.isError ? (
          <div className="mt-4">
            <InlineErrorCard
              message={
                isApiError(digitalBulldogsQuery.error)
                  ? digitalBulldogsQuery.error.message
                  : "Could not load Digital Bulldogs sync status."
              }
            />
          </div>
        ) : null}
        {digitalBulldogsListQuery.isError ? (
          <div className="mt-4">
            <InlineErrorCard
              message={
                isApiError(digitalBulldogsListQuery.error)
                  ? digitalBulldogsListQuery.error.message
                  : "Could not load Digital Bulldogs seed list."
              }
            />
          </div>
        ) : null}

        <h3 className="mt-6 text-sm font-semibold text-fg">Seed list</h3>
        {listLoading ? (
          <p className="mt-3 text-[13px] text-fg-muted">Loading seeds…</p>
        ) : seedRows.length === 0 ? (
          <p
            className="mt-3 text-[13px] text-fg-muted"
            data-testid="recipients-digital-bulldogs-empty"
          >
            No Digital Bulldogs seeds synced yet.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table
              className="w-full min-w-[32rem] text-left text-[13px]"
              data-testid="recipients-digital-bulldogs-table"
            >
              <thead>
                <tr className="border-b border-border text-caption font-medium tracking-wide text-fg-muted uppercase">
                  <th className="pr-3 pb-2 font-medium">Email</th>
                  <th className="pr-3 pb-2 font-medium">Name</th>
                  <th className="pr-3 pb-2 font-medium">Status</th>
                  <th className="pb-2 font-medium">Updated</th>
                </tr>
              </thead>
              <tbody>
                {seedRows.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-border/70 last:border-0"
                    data-testid="recipients-digital-bulldogs-row"
                  >
                    <td className="py-2.5 pr-3 font-medium text-fg">
                      {row.email}
                    </td>
                    <td className="py-2.5 pr-3 text-fg-muted">
                      {formatSeedName(row)}
                    </td>
                    <td className="py-2.5 pr-3 text-fg capitalize">
                      {row.status}
                    </td>
                    <td className="py-2.5 text-fg-muted">
                      <EtDateTime value={row.updated_at} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {seedCursor ? (
          <button
            type="button"
            className={cn(recipientsOutlineControl, "mt-4")}
            disabled={loadMoreMutation.isPending}
            onClick={() => loadMoreMutation.mutate()}
            data-testid="recipients-digital-bulldogs-load-more"
          >
            {loadMoreMutation.isPending ? "Loading…" : "Load more"}
          </button>
        ) : null}
        {seedRows.length > 0 ? (
          <p className="mt-3 text-[12px] text-fg-muted">
            Showing {seedRows.length.toLocaleString()} of{" "}
            {seedTotals.total.toLocaleString()}
            {seedTotals.bounced > 0
              ? ` (${seedTotals.bounced.toLocaleString()} inactive)`
              : ""}
          </p>
        ) : null}
      </section>

      {!canImport ? (
        <InlineErrorCard message="Operator access is required to import seed accounts or refresh Digital Bulldogs." />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-xl border border-border bg-surface p-5">
          <h2 className="text-sm font-semibold text-fg">
            Upload IMAP seed JSON
          </h2>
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
          <h2 className="text-sm font-semibold text-fg">Loaded IMAP seeds</h2>
          <p className="mt-1 text-[13px] text-fg-muted">
            Placement-check inboxes only. Passwords are encrypted at rest and
            are never shown here.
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
