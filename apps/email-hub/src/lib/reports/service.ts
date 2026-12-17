import {
  clickhouseQuery,
  type ClickHouseQueryParams,
} from "@workspace/db/clickhouse"
import { AppError } from "@workspace/shared"

import { buildEngagementTotalsQuery, buildReportQuery } from "./queries"
import { reportNameSchema, type ReportName, type ReportQuery } from "./schemas"

export type EngagementReportTotals = {
  opens: number
  unique_opens: number
  clicks: number
  unique_clicks: number
  unsubscribes: number
}

export type ReportResult = {
  name: ReportName
  from: string
  to: string
  include_machine: boolean
  data: Record<string, unknown>[]
  totals?: EngagementReportTotals
}

function asCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }
  return 0
}

export type ReportQueryRunner = (
  query: string,
  query_params?: ClickHouseQueryParams
) => Promise<Record<string, unknown>[]>

export function parseReportName(raw: string): ReportName {
  const parsed = reportNameSchema.safeParse(raw)
  if (!parsed.success) {
    throw AppError.notFound([{ path: "name", message: "Unknown report name" }])
  }
  return parsed.data
}

export async function getReport(
  name: ReportName,
  query: ReportQuery,
  runQuery: ReportQueryRunner = clickhouseQuery
): Promise<ReportResult> {
  const includeMachine = query.include_machine === true
  const plan = buildReportQuery({
    name,
    from: query.from,
    to: query.to,
    includeMachine,
    domain: query.domain,
  })

  if (name === "engagement") {
    const totalsPlan = buildEngagementTotalsQuery({
      from: query.from,
      to: query.to,
      includeMachine,
    })
    const [data, totalsRows] = await Promise.all([
      runQuery(plan.query, plan.query_params),
      runQuery(totalsPlan.query, totalsPlan.query_params),
    ])
    const totalsRow = totalsRows[0] ?? {}
    return {
      name,
      from: query.from,
      to: query.to,
      include_machine: includeMachine,
      data,
      totals: {
        opens: asCount(totalsRow.opens),
        unique_opens: asCount(totalsRow.unique_opens),
        clicks: asCount(totalsRow.clicks),
        unique_clicks: asCount(totalsRow.unique_clicks),
        unsubscribes: asCount(totalsRow.unsubscribes),
      },
    }
  }

  const data = await runQuery(plan.query, plan.query_params)

  return {
    name,
    from: query.from,
    to: query.to,
    include_machine: includeMachine,
    data,
  }
}
