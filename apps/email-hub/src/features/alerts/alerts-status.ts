import type { StatusBadgeStatus } from "@/components/app/status-badge"
import type { AlertListItem, AlertSeverity } from "@/features/alerts/api"

export type AlertStatusTabValue = "open" | "resolved" | "all"

export const ALERT_STATUS_TABS = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "all", label: "All" },
] as const satisfies readonly {
  value: AlertStatusTabValue
  label: string
}[]

export function parseAlertStatusTab(
  value: string | undefined
): AlertStatusTabValue {
  if (value === "resolved" || value === "all") {
    return value
  }
  return "open"
}

export function alertStatusToBadge(
  status: AlertListItem["status"]
): StatusBadgeStatus {
  return status === "resolved" ? "completed" : "open"
}

export function alertSeverityVariant(
  severity: AlertSeverity
): "info" | "warn" | "err" {
  if (severity === "critical") {
    return "err"
  }
  if (severity === "warning") {
    return "warn"
  }
  return "info"
}

export function alertSeverityLabel(severity: AlertSeverity): string {
  if (severity === "critical") {
    return "Critical"
  }
  if (severity === "warning") {
    return "Warning"
  }
  return "Info"
}

const ALERT_TYPE_LABELS: Record<string, string> = {
  offer_unsubscribe_url_changed: "Offer unsubscribe URL changed",
  everflow_offer_refresh_failed: "Everflow offer refresh failed",
  optizmo_sync_failed: "Optizmo sync failed",
  optizmo_first_download_manual: "Optizmo first download required",
  ses_paused: "SES paused",
  ses_rate_high: "SES rate high",
  send_late: "Send late",
  integration_down: "Integration down",
  queue_job_failed: "Queue job failed",
  blocklist_listed: "Blocklist listed",
}

export function alertTypeLabel(type: string): string {
  const known = ALERT_TYPE_LABELS[type]
  if (known) {
    return known
  }
  return type.replaceAll("_", " ")
}

export function shortAlertId(id: string): string {
  return id.slice(-8)
}

export function isAcknowledged(row: AlertListItem): boolean {
  return row.acknowledged_at != null
}
