"use client"

import type { ReactNode } from "react"
import { Send } from "lucide-react"
import Link from "next/link"
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { getEtAbbreviation } from "@workspace/shared/client"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { cn } from "@workspace/ui/lib/utils"

import {
  DateRangePicker,
  resolveDateRangePreset,
  type DateRangeSelection,
} from "@/components/app/date-range-picker"
import { EtDateTime } from "@/components/app/et-datetime"
import { InlineErrorCard } from "@/components/app/inline-error-card"
import { PageHeader } from "@/components/app/page-header"
import { appCardHeaderClass } from "@/components/app/card-styles"
import {
  appSelectContentClass,
  appSelectItemClass,
  appSelectTriggerClass,
} from "@/components/app/select-styles"
import { StatusBadge } from "@/components/app/status-badge"
import {
  fetchDashboardReport,
  type DashboardSummary,
} from "@/features/dashboard/api"
import { DashboardKpiChart } from "@/features/dashboard/dashboard-kpi-chart"
import {
  BOUNCE_PAUSE_PERCENT,
  BOUNCE_WARN_PERCENT,
  CLICK_TARGET_PERCENT,
  COMPLAINT_PAUSE_PERCENT,
  COMPLAINT_WARN_PERCENT,
  OPEN_TARGET_PERCENT,
  UNSUBSCRIBE_PAUSE_PERCENT,
  alertHeadline,
  buildIntegrationItems,
  dashboardSends,
  formatRate,
  kpiSeriesPerDay,
  limitTone,
  meterFill,
  normalizeEngagementRows,
  normalizeEngagementTotals,
  normalizeSendingRows,
  queuedSeriesPerDay,
  sendQueueDepth,
  summarizeRange,
  type DashboardKpiId,
  type MeterTone,
  type ScheduleFilter,
} from "@/features/dashboard/model"
import {
  DASHBOARD_POLL_INTERVAL_MS,
  useDashboardSummary,
} from "@/features/dashboard/use-dashboard-summary"
import type { AlertJson } from "@/lib/alerts/serialize"
import { isApiError } from "@/lib/api-client"
import { listQueryOptions } from "@/lib/query-options"
import type { SendJson } from "@/lib/sends/serialize"

const numberFmt = new Intl.NumberFormat("en-US")
const DASHBOARD_RANGE_MAX_DAYS = 1095

const SCHEDULE_OPTIONS: { value: ScheduleFilter; label: string }[] = [
  { value: "all", label: "Schedule" },
  { value: "upcoming", label: "Upcoming" },
  { value: "completed", label: "Completed" },
]

function formatCount(value: number): string {
  return numberFmt.format(value)
}

function formatWhen(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "—"
  }
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
  return `${formatted} ${getEtAbbreviation(date)}`
}

function Panel({
  title,
  description,
  action,
  children,
  testId,
  className,
  bodyClassName,
}: {
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
  testId?: string
  className?: string
  bodyClassName?: string
}) {
  return (
    <section
      className={cn(
        "rounded-xl border border-border bg-surface p-4",
        className
      )}
      data-testid={testId}
    >
      <header className="mb-4 flex shrink-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={appCardHeaderClass}>{title}</h2>
          {description ? (
            <p className="mt-0.5 text-sm text-fg-muted">{description}</p>
          ) : null}
        </div>
        {action}
      </header>
      <div className={cn(bodyClassName)}>{children}</div>
    </section>
  )
}

function KpiCard({
  label,
  value,
  selected,
  pending = false,
  onSelect,
}: {
  label: string
  value: string
  selected: boolean
  pending?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "flex min-h-[7.25rem] flex-col justify-between rounded-lg border px-5 py-5 text-left transition-colors duration-300 ease-out outline-none focus-visible:shadow-[0_0_0_3px_var(--ring)]",
        selected
          ? "border-primary bg-primary text-on-primary"
          : "border-border bg-surface text-fg hover:bg-surface-2"
      )}
    >
      <p
        className={cn(
          "text-sm font-medium transition-colors duration-300",
          selected ? "text-on-primary/70" : "text-fg-muted"
        )}
      >
        {label}
      </p>
      {pending ? (
        <span
          className={cn(
            "mt-3 block h-9 w-16 animate-pulse rounded",
            selected ? "bg-on-primary/20" : "bg-surface-2"
          )}
          aria-hidden
        />
      ) : (
        <p className="mt-3 text-[32px] leading-9 font-semibold tracking-tight tabular-nums">
          {value}
        </p>
      )}
    </button>
  )
}

function markerPercent(thresholdPercent: number, ceilingPercent: number) {
  if (ceilingPercent <= 0) {
    return 0
  }
  return Math.min(100, Math.max(0, (thresholdPercent / ceilingPercent) * 100))
}

function RateMeter({
  label,
  value,
  fill,
  description,
  barClassName,
  alertAt,
  pauseAt,
  alertLabel,
  pauseLabel,
}: {
  label: string
  value: string
  fill: number
  description: string
  barClassName: string
  alertAt?: number
  pauseAt?: number
  alertLabel?: string
  pauseLabel?: string
}) {
  const hasMarkers =
    alertAt != null &&
    pauseAt != null &&
    alertLabel != null &&
    pauseLabel != null

  return (
    <div className="py-4 first:pt-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium text-fg">{label}</h3>
        <p className="text-sm font-semibold text-fg tabular-nums">{value}</p>
      </div>

      {hasMarkers ? (
        <div className="relative mt-5 mb-1 h-4">
          <span
            className="absolute bottom-0 -translate-x-1/2 text-[11px] font-medium whitespace-nowrap text-fg"
            style={{ left: `${alertAt}%` }}
          >
            {alertLabel}
          </span>
          <span
            className={cn(
              "absolute bottom-0 text-[11px] font-medium whitespace-nowrap text-err",
              pauseAt >= 98 ? "right-0" : "-translate-x-1/2"
            )}
            style={pauseAt >= 98 ? undefined : { left: `${pauseAt}%` }}
          >
            {pauseLabel}
          </span>
        </div>
      ) : (
        <div className="mt-3" />
      )}

      <div
        className="relative h-2 rounded-full bg-surface-2"
        role="img"
        aria-label={`${label} ${value}`}
      >
        <div
          className={cn("h-2 rounded-full", barClassName)}
          style={{ width: `${fill}%` }}
        />
        {hasMarkers ? (
          <>
            <span
              className="absolute top-0 bottom-0 w-px bg-fg"
              style={{ left: `${alertAt}%` }}
              aria-hidden
            />
            <span
              className="absolute top-0 bottom-0 w-px bg-err"
              style={{ left: `calc(${pauseAt}% - 1px)` }}
              aria-hidden
            />
          </>
        ) : null}
      </div>

      <p className="mt-2 text-caption text-fg-muted">{description}</p>
    </div>
  )
}

function DashboardSendChart({
  kpi,
  rows,
  from,
  to,
  rangeLabel,
  pending,
  error,
  onRetry,
}: {
  kpi: DashboardKpiId
  rows: ReturnType<typeof kpiSeriesPerDay>
  from: string
  to: string
  rangeLabel: string
  pending: boolean
  error: unknown
  onRetry: () => void
}) {
  if (error) {
    return (
      <Panel title="Volume" testId="dashboard-sent-chart">
        <InlineErrorCard
          message={
            isApiError(error) ? error.message : "Could not load sent volume."
          }
          requestId={isApiError(error) ? error.requestId : null}
          onRetry={onRetry}
        />
      </Panel>
    )
  }
  if (pending) {
    return (
      <div
        className="h-[460px] animate-pulse rounded-xl border border-border bg-surface-2"
        data-testid="dashboard-sent-chart"
        aria-hidden
      />
    )
  }
  return (
    <DashboardKpiChart
      kpi={kpi}
      rows={rows}
      from={from}
      to={to}
      rangeLabel={rangeLabel}
      testId="dashboard-sent-chart"
    />
  )
}

function meterBarClass(tone: MeterTone): string {
  if (tone === "err") {
    return "bg-err"
  }
  if (tone === "warn") {
    return "bg-warn"
  }
  if (tone === "neutral") {
    return "bg-fg-muted"
  }
  return "bg-ok"
}

function alertDotClass(severity: AlertJson["severity"]): string {
  if (severity === "critical") {
    return "bg-err"
  }
  if (severity === "warning") {
    return "bg-warn"
  }
  return "bg-info"
}

function MeterSkeletons({ count }: { count: number }) {
  return (
    <div className="divide-y divide-border" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-3 py-4 first:pt-0 last:pb-0">
          <div className="flex items-center justify-between gap-3">
            <span className="h-4 w-24 animate-pulse rounded bg-surface-2" />
            <span className="h-4 w-10 animate-pulse rounded bg-surface-2" />
          </div>
          <span className="block h-2 w-full animate-pulse rounded-full bg-surface-2" />
          <span className="block h-3 w-4/5 animate-pulse rounded bg-surface-2" />
        </div>
      ))}
    </div>
  )
}

function OpenAlerts({
  alerts,
  totalCount,
  canViewAlerts,
}: {
  alerts: AlertJson[]
  totalCount: number
  canViewAlerts: boolean
}) {
  const truncated = totalCount > alerts.length
  return (
    <Panel
      title={
        totalCount > 0
          ? `Open alerts (${formatCount(totalCount)})`
          : "Open alerts"
      }
      description={
        truncated
          ? `Showing ${alerts.length} of ${formatCount(totalCount)}`
          : undefined
      }
      testId="dashboard-alerts"
      className="flex h-full min-h-[28.5rem] flex-col xl:max-h-[466px]"
      bodyClassName="min-h-0 flex-1 overflow-y-auto"
      action={
        canViewAlerts ? (
          <Link
            href="/alerts"
            className="text-sm font-medium text-link hover:underline"
          >
            View all
          </Link>
        ) : undefined
      }
    >
      {alerts.length === 0 ? (
        <p
          className="flex h-full items-center justify-center text-sm text-fg-muted"
          data-testid="dashboard-alerts-empty"
        >
          No open alerts.
        </p>
      ) : (
        <ul
          className="divide-y divide-border"
          data-testid="dashboard-alerts-list"
        >
          {alerts.map((alert) => {
            const headline = alertHeadline(alert)
            return (
              <li
                key={alert.id}
                className="flex gap-3 py-3 first:pt-0 last:pb-0"
                data-testid="dashboard-alert-row"
              >
                <span
                  className={cn(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    alertDotClass(alert.severity)
                  )}
                  aria-hidden
                />
                <div className="min-w-0">
                  <p
                    className="line-clamp-2 text-sm font-medium text-fg"
                    title={headline}
                  >
                    {headline}
                  </p>
                  <p className="text-caption text-fg-muted">
                    {formatWhen(alert.last_triggered_at)}
                    <span aria-hidden> · </span>
                    <span className="font-mono">{alert.type}</span>
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

const sendColumns =
  "grid w-full grid-cols-[minmax(0,1fr)_7.5rem_11rem_7.5rem] items-center gap-x-8"

function SendsTable({
  sends,
  schedule,
  hasAnySends,
  canCreateSend,
}: {
  sends: SendJson[]
  schedule: ScheduleFilter
  hasAnySends: boolean
  canCreateSend: boolean
}) {
  const isFilteredEmpty = schedule !== "all" || hasAnySends
  const emptyTitle =
    schedule === "upcoming"
      ? "No upcoming sends"
      : schedule === "completed"
        ? "No completed sends"
        : "No sends yet"
  const emptyDescription =
    schedule === "upcoming"
      ? "Scheduled, queued, and active sends will appear here."
      : schedule === "completed"
        ? "Completed sends will appear here once finished."
        : "Create your first campaign to start sending. Scheduled, active, and completed sends will appear here."

  return (
    <section
      className="rounded-xl border border-border bg-surface"
      data-testid="dashboard-sends"
    >
      <header className="flex items-center justify-between gap-3 px-4 pt-4">
        <h2 className={appCardHeaderClass}>Sends</h2>
        <Link href="/sends" className="text-sm text-fg-muted hover:text-fg">
          All sends
        </Link>
      </header>
      <div className="px-4 pt-3 pb-4">
        <div className="overflow-x-auto">
          <table className="block w-full min-w-[36rem] text-left text-sm">
            <caption className="sr-only">Recent and upcoming sends</caption>
            <thead className="block w-full">
              <tr
                className={cn(
                  sendColumns,
                  "pb-3 text-[11px] font-medium tracking-wide text-fg-muted uppercase"
                )}
              >
                <th scope="col" className="text-left font-medium">
                  Send
                </th>
                <th scope="col" className="text-left font-medium">
                  Status
                </th>
                <th
                  scope="col"
                  className="text-left font-medium whitespace-nowrap"
                >
                  {schedule === "upcoming"
                    ? "Scheduled (ET)"
                    : schedule === "completed"
                      ? "Completed (ET)"
                      : "Date (ET)"}
                </th>
                <th scope="col" className="text-right font-medium">
                  Recipients
                </th>
              </tr>
            </thead>
            {sends.length > 0 ? (
              <tbody className="block w-full">
                {sends.map((send) => (
                  <tr
                    key={send.id}
                    className={cn(sendColumns, "border-t border-border")}
                    data-testid="dashboard-send-row"
                  >
                    <th
                      scope="row"
                      className="min-w-0 py-3 font-medium text-fg"
                    >
                      <Link
                        href={`/sends/${send.id}`}
                        className="block truncate hover:underline"
                        title={send.name}
                      >
                        {send.name}
                      </Link>
                    </th>
                    <td className="py-3 whitespace-nowrap">
                      <StatusBadge status={send.status} />
                    </td>
                    <td className="py-3 whitespace-nowrap">
                      <EtDateTime
                        value={send.completed_at ?? send.scheduled_for}
                        className="text-[13px] text-fg-muted"
                      />
                    </td>
                    <td className="py-3 text-right whitespace-nowrap text-fg tabular-nums">
                      {send.counts.total > 0
                        ? formatCount(send.counts.total)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            ) : null}
          </table>
        </div>
        {sends.length === 0 ? (
          <div
            className="flex flex-col items-center rounded-lg bg-surface-2 px-6 py-10 text-center"
            data-testid="dashboard-sends-empty"
          >
            <div className="flex size-10 items-center justify-center rounded-full bg-accent/15 text-accent">
              <Send aria-hidden className="size-4" strokeWidth={1.75} />
            </div>
            <p className="mt-3 text-sm font-semibold text-fg">{emptyTitle}</p>
            <p className="mt-1 max-w-sm text-sm text-fg-muted">
              {emptyDescription}
            </p>
            {canCreateSend && !isFilteredEmpty ? (
              <Link
                href="/sends/new"
                className="mt-4 inline-flex h-8 items-center justify-center rounded-lg bg-accent px-3 text-sm font-medium text-on-primary hover:bg-accent/90"
                data-testid="dashboard-create-campaign"
              >
                Create first campaign
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}

function DashboardBody({
  data,
  from,
  to,
  rangeLabel,
  schedule,
  canViewAlerts,
  canCreateSend,
}: {
  data: DashboardSummary
  from: string
  to: string
  rangeLabel: string
  schedule: ScheduleFilter
  canViewAlerts: boolean
  canCreateSend: boolean
}) {
  const [selectedKpi, setSelectedKpi] = useState<DashboardKpiId>("sent")
  const queues = useMemo(() => data.queues ?? [], [data.queues])
  const hasSendQueue = queues.some((queue) => queue.queue === "send-email")
  const queuedCount = useMemo(() => sendQueueDepth(queues), [queues])
  const sendingQuery = useQuery({
    ...listQueryOptions(
      "reports",
      () => fetchDashboardReport("sending", { from, to }),
      ["sending", from, to]
    ),
    refetchInterval: DASHBOARD_POLL_INTERVAL_MS,
  })
  const engagementQuery = useQuery({
    ...listQueryOptions(
      "reports",
      () => fetchDashboardReport("engagement", { from, to }),
      ["engagement", from, to, false]
    ),
    refetchInterval: DASHBOARD_POLL_INTERVAL_MS,
  })

  const sendingRows = useMemo(() => {
    if (!sendingQuery.data) {
      return []
    }
    return normalizeSendingRows(sendingQuery.data.data)
  }, [sendingQuery.data])
  const engagementRows = useMemo(() => {
    if (!engagementQuery.data) {
      return null
    }
    return normalizeEngagementRows(engagementQuery.data.data)
  }, [engagementQuery.data])
  const engagementTotals = useMemo(
    () => normalizeEngagementTotals(engagementQuery.data?.totals),
    [engagementQuery.data]
  )
  const summary = useMemo(
    () => summarizeRange(sendingRows, engagementRows, engagementTotals),
    [engagementRows, engagementTotals, sendingRows]
  )
  const chartFrom = selectedKpi === "queued" ? data.day : from
  const chartTo = selectedKpi === "queued" ? data.day : to
  const chartRows = useMemo(() => {
    if (selectedKpi === "queued") {
      return queuedSeriesPerDay(data.day, data.day, queuedCount)
    }
    return kpiSeriesPerDay(from, to, sendingRows, selectedKpi)
  }, [data.day, from, queuedCount, selectedKpi, sendingRows, to])
  const sends = useMemo(
    () => dashboardSends(data.recent_sends, data.upcoming_sends, schedule),
    [data.recent_sends, data.upcoming_sends, schedule]
  )
  const hasAnySends =
    data.recent_sends.length > 0 || data.upcoming_sends.length > 0
  const integrations = useMemo(
    () =>
      buildIntegrationItems({
        integrations: data.integrations ?? [],
        alerts: data.integration_alerts ?? data.open_alerts,
        analytics: sendingQuery.isError
          ? "error"
          : sendingQuery.isSuccess
            ? "ok"
            : "pending",
        formatWhen,
      }),
    [
      data.integration_alerts,
      data.integrations,
      data.open_alerts,
      sendingQuery.isError,
      sendingQuery.isSuccess,
    ]
  )

  const volumeValue = (value: number) =>
    sendingQuery.isError ? "—" : formatCount(value)
  const engagementError = engagementQuery.error ?? sendingQuery.error
  const engagementPending = engagementQuery.isPending || sendingQuery.isPending

  return (
    <>
      <div
        className="grid grid-cols-2 gap-3 xl:grid-cols-5"
        data-testid="dashboard-kpis"
      >
        <KpiCard
          label="Sent"
          value={volumeValue(summary.sent)}
          pending={sendingQuery.isPending}
          selected={selectedKpi === "sent"}
          onSelect={() => setSelectedKpi("sent")}
        />
        <KpiCard
          label="Delivered"
          value={volumeValue(summary.delivered)}
          pending={sendingQuery.isPending}
          selected={selectedKpi === "delivered"}
          onSelect={() => setSelectedKpi("delivered")}
        />
        <KpiCard
          label="Bounced"
          value={volumeValue(summary.bounced)}
          pending={sendingQuery.isPending}
          selected={selectedKpi === "bounced"}
          onSelect={() => setSelectedKpi("bounced")}
        />
        <KpiCard
          label="Complaints"
          value={volumeValue(summary.complaints)}
          pending={sendingQuery.isPending}
          selected={selectedKpi === "complaints"}
          onSelect={() => setSelectedKpi("complaints")}
        />
        <KpiCard
          label="Queued"
          value={hasSendQueue ? formatCount(queuedCount) : "—"}
          selected={selectedKpi === "queued"}
          onSelect={() => setSelectedKpi("queued")}
        />
      </div>

      <div className="space-y-4">
        <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(18rem,0.9fr)]">
          <DashboardSendChart
            kpi={selectedKpi}
            rows={chartRows}
            from={chartFrom}
            to={chartTo}
            rangeLabel={rangeLabel}
            pending={selectedKpi !== "queued" && sendingQuery.isPending}
            error={selectedKpi === "queued" ? null : sendingQuery.error}
            onRetry={() => {
              void sendingQuery.refetch()
            }}
          />
          <OpenAlerts
            alerts={data.open_alerts}
            totalCount={data.open_alert_count}
            canViewAlerts={canViewAlerts}
          />
        </div>

        <div className="grid items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,0.85fr)_minmax(18rem,0.9fr)]">
          <Panel
            title="Sending reputation"
            description={`Selected range (${rangeLabel}) · SES auto-pauses on 24h rolling thresholds`}
            testId="dashboard-reputation"
            className="flex h-full flex-col"
            bodyClassName="flex min-h-0 flex-1 flex-col justify-between"
          >
            {sendingQuery.isError ? (
              <InlineErrorCard
                message={
                  isApiError(sendingQuery.error)
                    ? sendingQuery.error.message
                    : "Could not load sending reputation."
                }
                requestId={
                  isApiError(sendingQuery.error)
                    ? sendingQuery.error.requestId
                    : null
                }
                onRetry={() => {
                  void sendingQuery.refetch()
                }}
              />
            ) : sendingQuery.isPending ? (
              <MeterSkeletons count={2} />
            ) : (
              <div className="divide-y divide-border">
                <RateMeter
                  label="Bounce rate"
                  value={formatRate(summary.bounceRate)}
                  fill={meterFill(summary.bounceRate, BOUNCE_PAUSE_PERCENT)}
                  barClassName={meterBarClass(
                    limitTone(
                      summary.bounceRate,
                      BOUNCE_WARN_PERCENT,
                      BOUNCE_PAUSE_PERCENT
                    )
                  )}
                  alertAt={markerPercent(
                    BOUNCE_WARN_PERCENT,
                    BOUNCE_PAUSE_PERCENT
                  )}
                  pauseAt={100}
                  alertLabel={`Alert ${BOUNCE_WARN_PERCENT}%`}
                  pauseLabel={`Pause ${BOUNCE_PAUSE_PERCENT}%`}
                  description={`Selected range bounce rate (soft + hard). SES auto-pauses when 24h rolling rate hits ${BOUNCE_PAUSE_PERCENT}%.`}
                />
                <RateMeter
                  label="Complaint rate"
                  value={formatRate(summary.complaintRate)}
                  fill={meterFill(
                    summary.complaintRate,
                    COMPLAINT_PAUSE_PERCENT
                  )}
                  barClassName={meterBarClass(
                    limitTone(
                      summary.complaintRate,
                      COMPLAINT_WARN_PERCENT,
                      COMPLAINT_PAUSE_PERCENT
                    )
                  )}
                  alertAt={markerPercent(
                    COMPLAINT_WARN_PERCENT,
                    COMPLAINT_PAUSE_PERCENT
                  )}
                  pauseAt={100}
                  alertLabel={`Alert ${COMPLAINT_WARN_PERCENT}%`}
                  pauseLabel={`Pause ${COMPLAINT_PAUSE_PERCENT}%`}
                  description={`Selected range complaint rate (spam complaints). SES auto-pauses when 24h rolling rate hits ${COMPLAINT_PAUSE_PERCENT}%.`}
                />
              </div>
            )}
          </Panel>

          <Panel
            title="Engagement"
            testId="dashboard-engagement"
            className="flex h-full flex-col"
            bodyClassName="flex min-h-0 flex-1 flex-col justify-between"
          >
            {engagementError ? (
              <InlineErrorCard
                message={
                  isApiError(engagementError)
                    ? engagementError.message
                    : "Could not load engagement."
                }
                requestId={
                  isApiError(engagementError) ? engagementError.requestId : null
                }
                onRetry={() => {
                  if (engagementQuery.isError) {
                    void engagementQuery.refetch()
                  }
                  if (sendingQuery.isError) {
                    void sendingQuery.refetch()
                  }
                }}
              />
            ) : engagementPending ? (
              <MeterSkeletons count={3} />
            ) : (
              <div className="divide-y divide-border">
                <RateMeter
                  label="Open rate"
                  value={formatRate(summary.openRate)}
                  fill={meterFill(summary.openRate, OPEN_TARGET_PERCENT)}
                  barClassName="bg-accent"
                  description="Unique opens tracked via pixel. Apple MPP opens counted separately."
                />
                <RateMeter
                  label="Click rate"
                  value={formatRate(summary.clickRate)}
                  fill={meterFill(summary.clickRate, CLICK_TARGET_PERCENT)}
                  barClassName="bg-accent"
                  description="Unique clicks. Deduped per recipient per link."
                />
                <RateMeter
                  label="Unsubscribe rate"
                  value={formatRate(summary.unsubscribeRate)}
                  fill={meterFill(
                    summary.unsubscribeRate,
                    UNSUBSCRIBE_PAUSE_PERCENT
                  )}
                  barClassName="bg-accent"
                  description="One-click + preference-center unsubs. Counted against delivered."
                />
              </div>
            )}
          </Panel>

          <Panel
            title="Integrations"
            testId="dashboard-integrations"
            className="flex h-full flex-col lg:col-span-2 xl:col-span-1"
            bodyClassName="min-h-0 flex-1"
          >
            <ul className="divide-y divide-border">
              {integrations.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-fg">{item.name}</p>
                    <p
                      className="truncate text-caption text-fg-muted"
                      title={item.detail}
                    >
                      {item.detail}
                    </p>
                  </div>
                  <StatusBadge variant={item.tone}>{item.label}</StatusBadge>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <SendsTable
        sends={sends}
        schedule={schedule}
        hasAnySends={hasAnySends}
        canCreateSend={canCreateSend}
      />
    </>
  )
}

export function DashboardPage({
  canViewAlerts = false,
  canCreateSend = false,
}: {
  canViewAlerts?: boolean
  canCreateSend?: boolean
} = {}) {
  const summary = useDashboardSummary()
  const [dateRange, setDateRange] = useState<DateRangeSelection>(() =>
    resolveDateRangePreset("last_7_days", DASHBOARD_RANGE_MAX_DAYS)
  )
  const serverDay = summary.data?.day
  const effectiveDateRange = useMemo(() => {
    if (dateRange.preset === "custom" || !serverDay) {
      return dateRange
    }
    const anchor = new Date(`${serverDay}T12:00:00Z`)
    if (Number.isNaN(anchor.getTime())) {
      return dateRange
    }
    return resolveDateRangePreset(
      dateRange.preset,
      DASHBOARD_RANGE_MAX_DAYS,
      anchor
    )
  }, [dateRange, serverDay])
  const [schedule, setSchedule] = useState<ScheduleFilter>("all")
  const scheduleLabel =
    SCHEDULE_OPTIONS.find((item) => item.value === schedule)?.label ??
    "Schedule"

  return (
    <div className="space-y-4" data-testid="dashboard-page">
      <PageHeader
        title="Dashboard"
        actions={
          <>
            <Select
              value={schedule}
              onValueChange={(next) => {
                if (next != null) {
                  setSchedule(next as ScheduleFilter)
                }
              }}
            >
              <SelectTrigger
                aria-label="Schedule"
                size="default"
                data-testid="dashboard-schedule"
                className={appSelectTriggerClass}
              >
                <SelectValue placeholder="Schedule">
                  {scheduleLabel}
                </SelectValue>
              </SelectTrigger>
              <SelectContent
                align="end"
                side="bottom"
                sideOffset={6}
                className={appSelectContentClass}
              >
                {SCHEDULE_OPTIONS.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    className={appSelectItemClass}
                  >
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <DateRangePicker
              value={effectiveDateRange}
              onChange={setDateRange}
              maxDays={DASHBOARD_RANGE_MAX_DAYS}
              testId="dashboard-range"
            />
          </>
        }
      />

      {summary.isError ? (
        <InlineErrorCard
          message={
            isApiError(summary.error)
              ? summary.error.message
              : "Could not load dashboard."
          }
          requestId={isApiError(summary.error) ? summary.error.requestId : null}
          onRetry={() => {
            void summary.refetch()
          }}
        />
      ) : null}

      {summary.isLoading ? (
        <div
          className="h-48 animate-pulse rounded-md bg-surface-2"
          data-testid="dashboard-loading"
          aria-hidden
        />
      ) : null}

      {summary.data ? (
        <DashboardBody
          data={summary.data}
          from={effectiveDateRange.from}
          to={effectiveDateRange.to}
          rangeLabel={effectiveDateRange.label}
          schedule={schedule}
          canViewAlerts={canViewAlerts}
          canCreateSend={canCreateSend}
        />
      ) : null}
    </div>
  )
}
