export const SEED_PLACEMENT_CHECK_JOB_NAME = "seed-placement-check" as const
export const SEED_PLACEMENT_CHECK_INTERVAL_MS = 30 * 60_000
export const SEED_PLACEMENT_LOOKBACK_MS = 24 * 60 * 60_000

export type SeedPlacementCheckJobData = Record<string, never>
