import type { Metadata } from "next"
import Link from "next/link"
import { desc, eq } from "drizzle-orm"

import { fblComplaints, fblMessages } from "@workspace/db"
import { getDb } from "@workspace/db/client"
import { formatEtDateTime } from "@workspace/shared"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"

import { ForbiddenPage } from "@/components/app/full-page-message"
import { ModuleSectionNav } from "@/components/app/module-section-nav"
import { PageHeader } from "@/components/app/page-header"
import { FEEDBACK_SECTION_ITEMS } from "@/features/feedback/feedback-sections"
import { requireRoleForPage } from "@/lib/auth/require-role"
import { isDevEnvironmentBadgeVisible } from "@/lib/env-badge"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "FBL Inbox",
}

type PageProps = {
  searchParams: Promise<{ tab?: string }>
}

export default async function FblPage({ searchParams }: PageProps) {
  const access = await requireRoleForPage("operator", { nextPath: "/fbl" })
  if ("forbidden" in access) {
    return <ForbiddenPage />
  }

  const { tab } = await searchParams
  const activeTab = tab === "complaints" ? "complaints" : "inbox"
  const mailbox = isDevEnvironmentBadgeVisible()
    ? "complaint-dev@fbl.dataaccess1.net"
    : "complaint@fbl.dataaccess1.net"

  const db = getDb()
  const [inboxRows, complaintRows] = await Promise.all([
    db
      .select({
        id: fblMessages.id,
        receivedAt: fblMessages.receivedAt,
        fromAddr: fblMessages.fromAddr,
        subject: fblMessages.subject,
      })
      .from(fblMessages)
      .where(eq(fblMessages.kind, "inbox"))
      .orderBy(desc(fblMessages.receivedAt))
      .limit(200),
    db
      .select({
        id: fblComplaints.id,
        messageId: fblComplaints.messageId,
        receivedAt: fblMessages.receivedAt,
        feedbackType: fblComplaints.feedbackType,
        reportedDomain: fblComplaints.reportedDomain,
        dkimDomain: fblComplaints.dkimDomain,
        ehId: fblComplaints.ehId,
        sourceIp: fblComplaints.sourceIp,
        suppressedAt: fblComplaints.suppressedAt,
      })
      .from(fblComplaints)
      .innerJoin(fblMessages, eq(fblMessages.id, fblComplaints.messageId))
      .orderBy(desc(fblMessages.receivedAt))
      .limit(200),
  ])

  return (
    <main className="space-y-6">
      <ModuleSectionNav
        label="Feedback sections"
        current="fbl"
        testId="feedback-sections"
        items={FEEDBACK_SECTION_ITEMS}
      />

      <PageHeader
        title="FBL Inbox"
        description={`Latest 200 messages per tab for ${mailbox}. Gmail reports aggregate spam rates under Reports, not individual complaints.`}
      />

      <nav
        aria-label="FBL views"
        className="inline-flex rounded-lg border border-border bg-surface p-1"
        data-testid="fbl-view-tabs"
      >
        <Link
          href="/fbl"
          aria-current={activeTab === "inbox" ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
            activeTab === "inbox"
              ? "bg-fg text-bg"
              : "text-fg-muted hover:text-fg"
          )}
          data-testid="fbl-tab-inbox"
        >
          Inbox ({inboxRows.length})
        </Link>
        <Link
          href="/fbl?tab=complaints"
          aria-current={activeTab === "complaints" ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
            activeTab === "complaints"
              ? "bg-fg text-bg"
              : "text-fg-muted hover:text-fg"
          )}
          data-testid="fbl-tab-complaints"
        >
          Complaints ({complaintRows.length})
        </Link>
      </nav>

      {activeTab === "inbox" ? (
        <section
          aria-label="FBL inbox messages"
          className="overflow-x-auto rounded-lg border border-border bg-surface"
          data-testid="fbl-inbox-table"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-4">Received (ET)</TableHead>
                <TableHead className="px-4">From</TableHead>
                <TableHead className="px-4">Subject</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {inboxRows.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={3}
                    className="px-4 py-10 text-center text-fg-muted"
                    data-testid="fbl-inbox-empty"
                  >
                    No inbox messages received yet.
                  </TableCell>
                </TableRow>
              ) : (
                inboxRows.map((row) => {
                  const href = `/fbl/${encodeURIComponent(row.id)}`
                  return (
                    <TableRow key={row.id} data-testid={`fbl-row-${row.id}`}>
                      <TableCell className="px-4 text-fg-muted">
                        <Link
                          href={href}
                          className="block py-1 hover:underline"
                        >
                          {formatEtDateTime(row.receivedAt)}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-xs truncate px-4">
                        <Link
                          href={href}
                          className="block py-1 hover:underline"
                        >
                          {row.fromAddr ?? "(unknown sender)"}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-md truncate px-4 font-medium">
                        <Link
                          href={href}
                          className="block py-1 text-link hover:underline"
                        >
                          {row.subject ?? "(no subject)"}
                        </Link>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </section>
      ) : (
        <section
          aria-label="FBL complaint reports"
          className="overflow-x-auto rounded-lg border border-border bg-surface"
          data-testid="fbl-complaints-table"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-4">Received (ET)</TableHead>
                <TableHead className="px-4">Type</TableHead>
                <TableHead className="px-4">Reported domain</TableHead>
                <TableHead className="px-4">DKIM domain</TableHead>
                <TableHead className="px-4">X-EH-ID</TableHead>
                <TableHead className="px-4">Source IP</TableHead>
                <TableHead className="px-4">Suppressed (ET)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {complaintRows.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="px-4 py-10 text-center text-fg-muted"
                    data-testid="fbl-complaints-empty"
                  >
                    No ARF complaint reports received yet.
                  </TableCell>
                </TableRow>
              ) : (
                complaintRows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-testid={`fbl-complaint-row-${row.id}`}
                  >
                    <TableCell className="px-4 text-fg-muted">
                      {formatEtDateTime(row.receivedAt)}
                    </TableCell>
                    <TableCell className="px-4">
                      {row.feedbackType ?? "-"}
                    </TableCell>
                    <TableCell className="px-4">
                      {row.reportedDomain ?? "-"}
                    </TableCell>
                    <TableCell className="px-4">
                      {row.dkimDomain ?? "-"}
                    </TableCell>
                    <TableCell className="px-4 font-mono text-xs">
                      {row.ehId ?? "-"}
                    </TableCell>
                    <TableCell className="px-4 font-mono text-xs">
                      {row.sourceIp ?? "-"}
                    </TableCell>
                    <TableCell className="px-4 text-fg-muted">
                      {row.suppressedAt
                        ? formatEtDateTime(row.suppressedAt)
                        : "Not matched"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </section>
      )}
    </main>
  )
}
