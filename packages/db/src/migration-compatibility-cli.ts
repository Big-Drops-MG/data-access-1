import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { resolveClickHouseUrl } from "./clickhouse/env.js"
import {
  headMigrationDirs,
  materializeGitPaths,
  runMigrationCompatibility,
} from "./migration-compatibility.js"
import { resolveTestDatabaseUrls } from "./test-database.js"

const baseSha = process.env.MIGRATION_COMPAT_BASE_SHA?.trim()
if (!baseSha) {
  throw new Error(
    "MIGRATION_COMPAT_BASE_SHA is required (git SHA of the previous release / PR base)."
  )
}

const urls = resolveTestDatabaseUrls()
if (!urls) {
  throw new Error(
    "DATABASE_URL and DATABASE_MIGRATION_URL are required for migration compatibility."
  )
}
const { migrationUrl } = urls
const clickhouseUrl = resolveClickHouseUrl()
const head = headMigrationDirs()
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "emailhub-mig-compat-"))

try {
  materializeGitPaths(
    baseSha,
    ["packages/db/drizzle", "packages/db/clickhouse"],
    staging
  )

  const result = await runMigrationCompatibility({
    migrationUrl,
    clickhouseUrl,
    basePostgresDir: path.join(staging, "packages/db/drizzle"),
    headPostgresDir: head.postgres,
    baseClickhouseDir: path.join(staging, "packages/db/clickhouse"),
    headClickhouseDir: head.clickhouse,
  })

  process.stdout.write(
    [
      "Migration compatibility OK (SD#16.5 / T-118).",
      `Postgres fresh applied: ${result.postgres.freshApplied}`,
      `Postgres upgrade applied: ${result.postgres.upgradeApplied}`,
      `ClickHouse fresh applied: ${result.clickhouse.freshApplied.join(", ") || "(none)"}`,
      `ClickHouse upgrade applied: ${result.clickhouse.upgradeApplied.join(", ") || "(none)"}`,
      "",
    ].join("\n")
  )
} finally {
  fs.rmSync(staging, { recursive: true, force: true })
}
