"use client"

import type { ColumnDef } from "@tanstack/react-table"

import { EtDateTime } from "@/components/app/et-datetime"
import { StatusBadge } from "@/components/app/status-badge"
import type { RecipientListItem } from "@/features/recipients/api"
import { RecipientMessageStatusBadge } from "@/features/recipients/recipient-message-status-badge"
import { RecipientStatusBadge } from "@/features/recipients/recipient-status-badge"
import { RecipientTierBadge } from "@/features/recipients/recipient-tier-badge"

function EmptyCell() {
  return <span className="text-[13px] text-fg-muted">—</span>
}

function formatRecipientName(row: RecipientListItem): string {
  const parts = [row.first_name, row.last_name].filter((part): part is string =>
    Boolean(part?.trim())
  )
  return parts.length > 0 ? parts.join(" ") : "—"
}

const nameColumn: ColumnDef<RecipientListItem, unknown> = {
  id: "name",
  accessorFn: (row) => formatRecipientName(row),
  header: "Name",
  cell: ({ row }) => (
    <span className="text-[13px] text-fg-muted">
      {formatRecipientName(row.original)}
    </span>
  ),
}

const emailColumn: ColumnDef<RecipientListItem, unknown> = {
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
}

const tierColumn: ColumnDef<RecipientListItem, unknown> = {
  id: "tier",
  accessorKey: "tier",
  header: "Tier",
  cell: ({ row }) => <RecipientTierBadge tier={row.original.tier} />,
}

export const leadsColumns: ColumnDef<RecipientListItem, unknown>[] = [
  nameColumn,
  emailColumn,
  tierColumn,
]

export const recipientsColumns: ColumnDef<RecipientListItem, unknown>[] = [
  nameColumn,
  emailColumn,
  {
    id: "recipient_type",
    accessorKey: "recipient_type",
    header: "Type",
    cell: ({ row }) =>
      row.original.recipient_type === "seed" ? (
        <StatusBadge variant="info">Seed</StatusBadge>
      ) : (
        <StatusBadge variant="neutral">Lead</StatusBadge>
      ),
  },
  {
    id: "status",
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => (
      <RecipientStatusBadge
        status={row.original.status}
        unsubscribed={row.original.unsubscribed}
      />
    ),
  },
  tierColumn,
  {
    id: "offer",
    accessorFn: (row) => row.offer?.external_ref ?? null,
    header: "Offer",
    cell: ({ row }) =>
      row.original.offer ? (
        <span
          className="block truncate font-mono text-[13px] text-fg"
          title={row.original.offer.name}
        >
          {row.original.offer.external_ref}
        </span>
      ) : (
        <EmptyCell />
      ),
  },
  {
    id: "last_message",
    accessorFn: (row) => row.last_message?.status ?? null,
    header: "Last message",
    cell: ({ row }) => {
      const last = row.original.last_message
      if (!last) {
        return <EmptyCell />
      }
      return <RecipientMessageStatusBadge status={last.status} />
    },
  },
  {
    id: "last_emailed_at",
    accessorKey: "last_emailed_at",
    header: "Last activity (ET)",
    cell: ({ row }) =>
      row.original.last_emailed_at ? (
        <EtDateTime
          value={row.original.last_emailed_at}
          className="text-[13px] text-fg-muted"
        />
      ) : (
        <EmptyCell />
      ),
  },
]
