"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { RefreshCw } from "lucide-react"
import type { ReactNode } from "react"
import { useState } from "react"
import { toast } from "sonner"

import { DataTable } from "@/components/app/data-table"
import { EtDateTime } from "@/components/app/et-datetime"
import type { DataTablePageSize } from "@/lib/data-table/page-size"
import { InlineErrorCard } from "@/components/app/inline-error-card"
import { PageHeader } from "@/components/app/page-header"
import { StatusBadge } from "@/components/app/status-badge"
import {
  fetchDigitalBulldogsSeedList,
  fetchDigitalBulldogsSyncStatus,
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

function syncStatusTone(status: string | null): string {
  if (!status) {
    return "text-fg-muted"
  }
  const normalized = status.toLowerCase()
  if (
    normalized === "ok" ||
    normalized === "success" ||
    normalized === "succeeded" ||
    normalized === "active" ||
    normalized === "healthy"
  ) {
    return "text-ok"
  }
  if (
    normalized === "error" ||
    normalized === "failed" ||
    normalized === "inactive"
  ) {
    return "text-err"
  }
  if (
    normalized === "running" ||
    normalized === "pending" ||
    normalized === "syncing" ||
    normalized === "degraded"
  ) {
    return "text-warn"
  }
  return "text-fg"
}

function SeedStatCard({
  label,
  value,
  valueClassName,
  pending = false,
}: {
  label: string
  value: ReactNode
  valueClassName?: string
  pending?: boolean
}) {
  return (
    <div className="flex min-h-[7.25rem] flex-col justify-between rounded-lg border border-border bg-surface px-5 py-5 text-left text-fg">
      <p className="text-sm font-medium text-fg-muted">{label}</p>
      {pending ? (
        <span
          className="mt-3 block h-9 w-16 animate-pulse rounded bg-surface-2"
          aria-hidden
        />
      ) : (
        <div
          className={cn(
            "mt-3 text-[32px] leading-9 font-semibold tracking-tight tabular-nums",
            valueClassName
          )}
        >
          {value}
        </div>
      )}
    </div>
  )
}

const seedColumns: ColumnDef<DigitalBulldogsSeedListItem, unknown>[] = [
  {
    id: "email",
    accessorKey: "email",
    header: "Email",
    cell: ({ row }) => (
      <span
        className="block truncate text-[13px] font-medium text-fg"
        title={row.original.email}
      >
        {row.original.email}
      </span>
    ),
    enableHiding: false,
  },
  {
    id: "name",
    accessorFn: (row) => formatSeedName(row),
    header: "Name",
    cell: ({ row }) => (
      <span className="text-[13px] text-fg-muted">
        {formatSeedName(row.original)}
      </span>
    ),
  },
  {
    id: "status",
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) =>
      row.original.status === "active" ? (
        <StatusBadge variant="ok">Active</StatusBadge>
      ) : (
        <StatusBadge variant="err">Inactive</StatusBadge>
      ),
  },
  {
    id: "updated_at",
    accessorKey: "updated_at",
    header: "Updated (ET)",
    cell: ({ row }) => (
      <EtDateTime
        value={row.original.updated_at}
        className="text-[13px] text-fg-muted"
      />
    ),
  },
]

export function RecipientsSeedsPage({
  canImport = false,
}: RecipientsSeedsPageProps) {
  const queryClient = useQueryClient()
  const [pageSize, setPageSize] = useState<DataTablePageSize>(50)
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null])
  const currentCursor = cursorStack[cursorStack.length - 1] ?? null

  const digitalBulldogsQuery = useQuery({
    queryKey: listQueryKey("digital-bulldogs-sync"),
    queryFn: fetchDigitalBulldogsSyncStatus,
  })

  const digitalBulldogsListQuery = useQuery({
    queryKey: [
      ...listQueryKey("digital-bulldogs-seeds"),
      pageSize,
      currentCursor,
    ],
    queryFn: () =>
      fetchDigitalBulldogsSeedList({
        limit: pageSize,
        cursor: currentCursor,
      }),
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

  const digitalBulldogs = digitalBulldogsQuery.data
  const lastSuccess = digitalBulldogs?.sync?.last_success_at ?? null
  const syncStatus = digitalBulldogs?.sync?.status ?? null
  const listData = digitalBulldogsListQuery.data
  const seedRows = listData?.data ?? []
  const nextCursor = listData?.next_cursor ?? null
  const seedTotals = {
    total: listData?.total ?? 0,
    active: listData?.active ?? 0,
    bounced: listData?.bounced ?? 0,
  }
  const listLoading =
    digitalBulldogsListQuery.isPending && !digitalBulldogsListQuery.data

  const pageSummary =
    seedTotals.total === 0
      ? "0 of 0"
      : `${seedRows.length.toLocaleString()} of ${seedTotals.total.toLocaleString()}${
          seedTotals.bounced > 0
            ? ` (${seedTotals.bounced.toLocaleString()} inactive)`
            : ""
        }`

  return (
    <div className="space-y-6" data-testid="recipients-digital-bulldogs">
      <PageHeader
        title="Recipients"
        description="Everyone Email Hub has emailed or imported. Tier comes from Arohaa."
        actions={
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
                "size-3.5",
                digitalBulldogsMutation.isPending && "animate-spin"
              )}
              strokeWidth={1.75}
              aria-hidden
            />
            Refresh Digital Bulldogs
          </button>
        }
      />

      <RecipientsTabs active="seeds" />

      {!canImport ? (
        <InlineErrorCard message="Operator access is required to refresh Digital Bulldogs." />
      ) : null}

      {digitalBulldogsQuery.isError ? (
        <InlineErrorCard
          message={
            isApiError(digitalBulldogsQuery.error)
              ? digitalBulldogsQuery.error.message
              : "Could not load Digital Bulldogs sync status."
          }
        />
      ) : null}

      {digitalBulldogsListQuery.isError ? (
        <InlineErrorCard
          message={
            isApiError(digitalBulldogsListQuery.error)
              ? digitalBulldogsListQuery.error.message
              : "Could not load Digital Bulldogs seed list."
          }
        />
      ) : null}

      <div
        className="grid grid-cols-2 gap-3 xl:grid-cols-5"
        data-testid="recipients-seeds-stats"
      >
        <SeedStatCard
          label="Configured"
          pending={digitalBulldogsQuery.isLoading}
          value={digitalBulldogs?.configured ? "Yes" : "No"}
          valueClassName={digitalBulldogs?.configured ? "text-ok" : "text-err"}
        />
        <SeedStatCard
          label="Last sync"
          pending={digitalBulldogsQuery.isLoading}
          value={
            lastSuccess ? (
              <EtDateTime
                value={lastSuccess}
                className="text-lg font-semibold"
              />
            ) : (
              "—"
            )
          }
          valueClassName={lastSuccess ? "text-lg leading-7" : "text-fg-muted"}
        />
        <SeedStatCard
          label="Status"
          pending={digitalBulldogsQuery.isLoading}
          value={syncStatus ?? "—"}
          valueClassName={cn("capitalize", syncStatusTone(syncStatus))}
        />
        <SeedStatCard
          label="Active seeds"
          pending={listLoading}
          value={seedTotals.active.toLocaleString()}
          valueClassName={seedTotals.active > 0 ? "text-ok" : "text-fg"}
        />
        <SeedStatCard
          label="Total tracked"
          pending={listLoading}
          value={seedTotals.total.toLocaleString()}
        />
      </div>

      <DataTable
        storageKey="recipients-seeds"
        columns={seedColumns}
        data={seedRows}
        getRowId={(row) => row.id}
        nextCursor={nextCursor}
        pageSize={pageSize}
        onPageSizeChange={(next) => {
          setPageSize(next)
          setCursorStack([null])
        }}
        onNextPage={() => {
          if (nextCursor) {
            setCursorStack((prev) => [...prev, nextCursor])
          }
        }}
        onPreviousPage={() => {
          setCursorStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))
        }}
        canPreviousPage={cursorStack.length > 1}
        isLoading={listLoading}
        showColumnToggle={false}
        equalColumnWidths
        animateRows
        pageSummary={pageSummary}
        testIdPrefix="recipients-digital-bulldogs"
        emptyState={
          <p
            className="px-4 py-10 text-center text-body text-fg-muted"
            data-testid="recipients-digital-bulldogs-empty"
          >
            No Digital Bulldogs seeds synced yet.
          </p>
        }
      />
    </div>
  )
}
