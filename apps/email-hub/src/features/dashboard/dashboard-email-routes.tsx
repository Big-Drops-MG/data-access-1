"use client"

import type { ReactNode } from "react"
import Link from "next/link"

import { appCardHeaderClass } from "@/components/app/card-styles"
import { StatusBadge } from "@/components/app/status-badge"
import type { DashboardEmailRoute } from "@/features/dashboard/api"

function SectionCard({
  title,
  description,
  action,
  children,
  testId,
}: {
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
  testId?: string
}) {
  return (
    <section
      className="overflow-hidden rounded-xl border border-border bg-surface"
      data-testid={testId}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className={appCardHeaderClass}>{title}</h2>
          {description ? (
            <p className="text-[12px] text-fg-muted">{description}</p>
          ) : null}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

function EmailRoutesList({ routes }: { routes: DashboardEmailRoute[] }) {
  if (routes.length === 0) {
    return (
      <p
        className="px-4 py-10 text-center text-sm text-fg-muted"
        data-testid="dashboard-email-routes-empty"
      >
        No email routes. A send is skipped until this type has an active route.
      </p>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
        <thead className="bg-surface-2 text-caption font-medium tracking-wide text-fg-muted uppercase">
          <tr>
            <th className="px-4 py-2.5 font-medium">Email type</th>
            <th className="px-4 py-2.5 font-medium">Offer</th>
            <th className="px-4 py-2.5 font-medium">Template</th>
            <th className="px-4 py-2.5 font-medium">Sender</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {routes.map((route) => (
            <tr
              key={route.id}
              className="border-t border-border"
              data-testid="dashboard-email-route-row"
            >
              <th scope="row" className="px-4 py-2.5 font-medium text-fg">
                <Link
                  href="/email-routes"
                  className="font-mono text-[12px] text-link hover:underline"
                >
                  {route.email_type}
                </Link>
              </th>
              <td className="px-4 py-2.5 text-fg">
                {route.offer_id ? (route.offer_name ?? "Offer") : "No offer"}
              </td>
              <td className="px-4 py-2.5 text-fg">{route.template_name}</td>
              <td className="px-4 py-2.5 font-mono text-[13px] text-fg-muted">
                {route.sender_email}
              </td>
              <td className="px-4 py-2.5">
                <StatusBadge
                  status={route.status === "inactive" ? "archived" : "active"}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function DashboardEmailRoutes({
  routes,
}: {
  routes: DashboardEmailRoute[]
}) {
  return (
    <SectionCard
      title="Email routes"
      description="Routes the send path uses for each email type"
      action={
        <Link
          href="/email-routes"
          className="text-sm font-medium text-link hover:underline"
        >
          View all
        </Link>
      }
      testId="dashboard-email-routes"
    >
      <EmailRoutesList routes={routes} />
    </SectionCard>
  )
}
