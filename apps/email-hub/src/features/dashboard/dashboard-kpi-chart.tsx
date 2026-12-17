"use client"

import { useMemo } from "react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import { appCardHeaderClass } from "@/components/app/card-styles"
import type { DashboardKpiId, KpiSeriesDay } from "@/features/dashboard/model"

const countFmt = new Intl.NumberFormat("en-US")
const compactAxisFmt = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
})

function formatCount(value: number): string {
  return countFmt.format(value)
}

function formatAxisCount(value: number): string {
  if (Math.abs(value) >= 10_000) {
    return compactAxisFmt.format(value)
  }
  return countFmt.format(value)
}

const KPI_META: Record<
  DashboardKpiId,
  {
    titleDay: string
    titleWeek: string
    titleMonth: string
    color: string
    name: string
  }
> = {
  sent: {
    titleDay: "Sent per day",
    titleWeek: "Sent per week",
    titleMonth: "Sent per month",
    color: "#00acc1",
    name: "Sent",
  },
  delivered: {
    titleDay: "Delivered per day",
    titleWeek: "Delivered per week",
    titleMonth: "Delivered per month",
    color: "#00acc1",
    name: "Delivered",
  },
  bounced: {
    titleDay: "Bounced per day",
    titleWeek: "Bounced per week",
    titleMonth: "Bounced per month",
    color: "#ef4444",
    name: "Bounced",
  },
  complaints: {
    titleDay: "Complaints per day",
    titleWeek: "Complaints per week",
    titleMonth: "Complaints per month",
    color: "#f59e0b",
    name: "Complaints",
  },
  queued: {
    titleDay: "Queued",
    titleWeek: "Queued",
    titleMonth: "Queued",
    color: "#6366f1",
    name: "Queued",
  },
}

const shortDayFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})

const shortMonthFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
})

type Granularity = "day" | "week" | "month"

type BucketPoint = {
  key: string
  label: string
  value: number
}

function weekStartIso(date: Date): string {
  const start = new Date(date)
  start.setUTCDate(start.getUTCDate() - start.getUTCDay())
  return start.toISOString().slice(0, 10)
}

function chooseGranularity(days: number): Granularity {
  if (days <= 31) {
    return "day"
  }
  if (days <= 180) {
    return "week"
  }
  return "month"
}

function buildBucketedSeries(
  rows: KpiSeriesDay[],
  from: string,
  to: string
): { granularity: Granularity; points: BucketPoint[] } {
  const start = new Date(`${from}T00:00:00Z`)
  const end = new Date(`${to}T00:00:00Z`)
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start > end
  ) {
    return {
      granularity: "day",
      points: rows.map((row) => ({
        key: row.day,
        label: row.label,
        value: row.value,
      })),
    }
  }

  const totalDays =
    Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1
  const granularity = chooseGranularity(totalDays)
  const buckets = new Map<string, BucketPoint>()

  if (granularity === "day") {
    const cursor = new Date(start)
    while (cursor <= end) {
      const key = cursor.toISOString().slice(0, 10)
      buckets.set(key, {
        key,
        label: shortDayFmt.format(cursor),
        value: 0,
      })
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
    for (const row of rows) {
      const bucket = buckets.get(row.day)
      if (bucket) {
        bucket.value += row.value
      }
    }
  } else if (granularity === "week") {
    const cursor = new Date(`${weekStartIso(start)}T00:00:00Z`)
    while (cursor <= end) {
      const key = cursor.toISOString().slice(0, 10)
      buckets.set(key, {
        key,
        label: shortDayFmt.format(cursor),
        value: 0,
      })
      cursor.setUTCDate(cursor.getUTCDate() + 7)
    }
    for (const row of rows) {
      const rowDate = new Date(`${row.day}T00:00:00Z`)
      if (Number.isNaN(rowDate.getTime())) {
        continue
      }
      const key = weekStartIso(rowDate)
      const bucket = buckets.get(key)
      if (bucket) {
        bucket.value += row.value
      }
    }
  } else {
    const cursor = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)
    )
    const endMonth = new Date(
      Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1)
    )
    while (cursor <= endMonth) {
      const key = cursor.toISOString().slice(0, 7)
      buckets.set(key, {
        key,
        label: shortMonthFmt.format(cursor),
        value: 0,
      })
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
    for (const row of rows) {
      const key = row.day.slice(0, 7)
      const bucket = buckets.get(key)
      if (bucket) {
        bucket.value += row.value
      }
    }
  }

  return {
    granularity,
    points: [...buckets.values()],
  }
}

export function DashboardKpiChart({
  kpi,
  rows,
  from,
  to,
  rangeLabel,
  testId = "dashboard-sent-chart",
}: {
  kpi: DashboardKpiId
  rows: KpiSeriesDay[]
  from: string
  to: string
  rangeLabel: string
  testId?: string
}) {
  const meta = KPI_META[kpi]
  const { granularity, points: data } = useMemo(
    () => buildBucketedSeries(rows, from, to),
    [rows, from, to]
  )
  const hasNonZero = data.some((row) => row.value > 0)
  const heading =
    granularity === "day"
      ? meta.titleDay
      : granularity === "week"
        ? meta.titleWeek
        : meta.titleMonth

  const xTicks = useMemo(() => {
    const count = data.length
    if (count <= 10) {
      return undefined
    }
    const targetTicks = 7
    const step = Math.max(1, Math.ceil((count - 1) / (targetTicks - 1)))
    const ticks: string[] = []
    for (let i = 0; i < count; i += step) {
      const item = data[i]
      if (item) {
        ticks.push(item.label)
      }
    }
    const last = data[count - 1]
    if (last && ticks[ticks.length - 1] !== last.label) {
      if (
        ticks.length > 1 &&
        count - 1 - (ticks.length - 1) * step < step / 2
      ) {
        ticks[ticks.length - 1] = last.label
      } else {
        ticks.push(last.label)
      }
    }
    return ticks
  }, [data])

  const barSize = data.length <= 14 ? 26 : data.length <= 28 ? 18 : 12

  return (
    <section
      className="overflow-hidden rounded-xl border border-border bg-surface p-5"
      data-testid={testId}
    >
      <header className="mb-4 grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_auto_1fr]">
        <h2 className={appCardHeaderClass}>{heading}</h2>
        <div className="flex items-center gap-4 text-[12px] text-fg-muted sm:justify-center">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="size-2.5 rounded-[3px]"
              style={{ backgroundColor: meta.color }}
              aria-hidden
            />
            {meta.name}
          </span>
        </div>
        <p className="text-[12px] text-fg-muted sm:justify-self-end">
          {kpi === "queued" ? "Current queue depth" : rangeLabel}
        </p>
      </header>

      <div
        className="h-[380px] w-full rounded-lg bg-surface-2/40 pt-3 pr-3 pb-1"
        role="img"
        aria-label={`${heading} bar chart`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 8, right: 16, left: 0, bottom: 4 }}
            barSize={barSize}
          >
            <CartesianGrid
              vertical={false}
              stroke="var(--border)"
              strokeOpacity={0.6}
            />
            <XAxis
              dataKey="label"
              ticks={xTicks}
              interval={0}
              axisLine={false}
              tickLine={false}
              dy={8}
              padding={{ left: 8, right: 8 }}
              tick={{ fill: "var(--fg-muted)", fontSize: 12 }}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
              domain={hasNonZero ? [0, "auto"] : [0, 10]}
              ticks={hasNonZero ? undefined : [0, 5, 10]}
              width={52}
              tick={{ fill: "var(--fg-muted)", fontSize: 12 }}
              tickFormatter={(value: number) => formatAxisCount(value)}
            />
            <Tooltip
              cursor={{ fill: "var(--surface-2)", opacity: 0.45 }}
              contentStyle={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
                borderRadius: "8px",
                fontSize: "12px",
                color: "var(--fg)",
              }}
              labelStyle={{
                fontWeight: 600,
                marginBottom: "4px",
                color: "var(--fg)",
              }}
              formatter={(value) => [
                formatCount(typeof value === "number" ? value : Number(value)),
                meta.name,
              ]}
            />
            <Bar
              dataKey="value"
              name={meta.name}
              fill={meta.color}
              radius={[6, 6, 0, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
