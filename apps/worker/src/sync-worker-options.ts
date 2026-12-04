import { OPTIZMO_SYNC_WORKER_CONCURRENCY } from "@workspace/shared"

export function syncWorkerOptions(): { concurrency: number } {
  return { concurrency: OPTIZMO_SYNC_WORKER_CONCURRENCY }
}
