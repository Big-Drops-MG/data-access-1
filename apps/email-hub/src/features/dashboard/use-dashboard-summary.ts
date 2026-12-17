"use client"

import { useQuery } from "@tanstack/react-query"

import { fetchDashboardSummary } from "@/features/dashboard/api"
import { listQueryOptions } from "@/lib/query-options"

export const DASHBOARD_POLL_INTERVAL_MS = 30_000

export function useDashboardSummary() {
  return useQuery({
    ...listQueryOptions("dashboard", () => fetchDashboardSummary(), "summary"),
    refetchInterval: DASHBOARD_POLL_INTERVAL_MS,
  })
}
