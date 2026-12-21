import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { eq } from "drizzle-orm"

import { fblMessages } from "@workspace/db"
import { getDb } from "@workspace/db/client"
import { formatEtDateTime } from "@workspace/shared"

import { ForbiddenPage } from "@/components/app/full-page-message"
import { ModuleSectionNav } from "@/components/app/module-section-nav"
import { PageHeader } from "@/components/app/page-header"
import { FEEDBACK_SECTION_ITEMS } from "@/features/feedback/feedback-sections"
import { requireRoleForPage } from "@/lib/auth/require-role"
import {
  FBL_IFRAME_SANDBOX,
  buildFblSrcDoc,
  isFblMessageUuid,
} from "@/lib/fbl/view"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "FBL Message",
}

type PageProps = {
  params: Promise<{ id: string }>
}

export default async function FblMessageDetailPage({ params }: PageProps) {
  const { id } = await params
  const access = await requireRoleForPage("operator", {
    nextPath: `/fbl/${id}`,
  })
  if ("forbidden" in access) {
    return <ForbiddenPage />
  }

  if (!isFblMessageUuid(id)) {
    notFound()
  }

  const db = getDb()
  const msg = await db.query.fblMessages.findFirst({
    where: eq(fblMessages.id, id),
  })
  if (!msg) {
    notFound()
  }

  const subject = msg.subject ?? "(no subject)"

  return (
    <main className="space-y-6">
      <ModuleSectionNav
        label="Feedback sections"
        current="fbl"
        testId="feedback-sections"
        items={FEEDBACK_SECTION_ITEMS}
      />

      <PageHeader
        title={subject}
        breadcrumbs={[
          { label: "Feedback", href: "/feedback" },
          { label: "FBL Inbox", href: "/fbl" },
          { label: subject },
        ]}
        actions={
          <Link
            href="/fbl"
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium text-fg hover:bg-surface-2"
          >
            Back to FBL Inbox
          </Link>
        }
      />

      <dl className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-surface p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-fg-muted">From</dt>
          <dd
            className="mt-1 font-medium text-fg"
            data-testid="fbl-detail-from"
          >
            {msg.fromAddr ?? "(unknown sender)"}
          </dd>
        </div>
        <div>
          <dt className="text-fg-muted">Received (ET)</dt>
          <dd
            className="mt-1 font-medium text-fg"
            data-testid="fbl-detail-received"
          >
            {formatEtDateTime(msg.receivedAt)}
          </dd>
        </div>
        <div>
          <dt className="text-fg-muted">Kind</dt>
          <dd
            className="mt-1 font-medium text-fg"
            data-testid="fbl-detail-kind"
          >
            {msg.kind}
          </dd>
        </div>
      </dl>

      <section aria-label="Email body">
        <iframe
          title={subject}
          sandbox={FBL_IFRAME_SANDBOX}
          referrerPolicy="no-referrer"
          srcDoc={buildFblSrcDoc(msg)}
          className="h-[70vh] w-full rounded border border-border bg-white"
          data-testid="fbl-message-iframe"
        />
      </section>
    </main>
  )
}
