import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { createClient } from "@clickhouse/client"
import { Client } from "pg"

import { quoteIdentifier } from "./app-role.js"
import { CLICKHOUSE_DATABASE } from "./clickhouse/env.js"
import { migrateClickHouse } from "./clickhouse/migrate.js"
import { clickhouseMigrationsDir } from "./clickhouse/migrations.js"
import { databaseUrlIdentity, sslForDatabaseUrl } from "./connection-policy.js"
import { applyPostgresMigrations } from "./postgres-migrate.js"
import { withDatabase } from "./test-database.js"

const MAINTENANCE_DATABASE = "postgres"
const PACKAGE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
)

export function postgresMigrationsDir(packageRoot = PACKAGE_ROOT): string {
  return path.join(packageRoot, "drizzle")
}

export type MigrationCompatibilityResult = {
  postgres: {
    freshApplied: number
    upgradeApplied: number
  }
  clickhouse: {
    freshApplied: string[]
    upgradeApplied: string[]
  }
}

export function assertShippedMigrationsUnchanged(
  baseDir: string,
  headDir: string
): void {
  const baseFiles = listRelativeFiles(baseDir)
  if (baseFiles.length === 0) {
    throw new Error(`No migration files found under ${baseDir}`)
  }

  for (const relative of baseFiles) {
    if (relative === "meta/_journal.json") {
      continue
    }
    const basePath = path.join(baseDir, relative)
    const headPath = path.join(headDir, relative)
    if (!fs.existsSync(headPath)) {
      throw new Error(
        `Shipped migration removed: ${relative}. Never delete a merged migration.`
      )
    }
    const baseContent = fs.readFileSync(basePath)
    const headContent = fs.readFileSync(headPath)
    if (!baseContent.equals(headContent)) {
      throw new Error(
        `Shipped migration edited: ${relative}. Never edit a merged migration; add a new one.`
      )
    }
  }
}

export function materializeGitPaths(
  gitRef: string,
  relativePaths: readonly string[],
  destRoot: string,
  repoRoot?: string
): void {
  const root =
    repoRoot ??
    spawnSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).stdout.trim()
  if (!root) {
    throw new Error("Unable to resolve git repository root.")
  }

  fs.mkdirSync(destRoot, { recursive: true })
  const archive = spawnSync(
    "git",
    ["archive", "--format=tar", gitRef, ...relativePaths],
    {
      cwd: root,

      encoding: "buffer",
      maxBuffer: 32 * 1024 * 1024,
    }
  )
  if (archive.status !== 0) {
    throw new Error(
      `git archive ${gitRef} failed: ${archive.stderr?.toString("utf8") || "unknown error"}`
    )
  }

  const extract = spawnSync("tar", ["-x", "-C", destRoot], {
    input: archive.stdout,
    encoding: "buffer",
    maxBuffer: 32 * 1024 * 1024,
  })
  if (extract.status !== 0) {
    throw new Error(
      `tar extract failed: ${extract.stderr?.toString("utf8") || "unknown error"}`
    )
  }
}

export async function runMigrationCompatibility(input: {
  migrationUrl: string
  clickhouseUrl: string
  basePostgresDir: string
  headPostgresDir: string
  baseClickhouseDir: string
  headClickhouseDir: string
}): Promise<MigrationCompatibilityResult> {
  assertShippedMigrationsUnchanged(input.basePostgresDir, input.headPostgresDir)
  assertShippedMigrationsUnchanged(
    input.baseClickhouseDir,
    input.headClickhouseDir
  )

  const postgres = await runPostgresCompatibility({
    migrationUrl: input.migrationUrl,
    baseDir: input.basePostgresDir,
    headDir: input.headPostgresDir,
  })

  const clickhouse = await runClickHouseCompatibility({
    clickhouseUrl: input.clickhouseUrl,
    baseDir: input.baseClickhouseDir,
    headDir: input.headClickhouseDir,
  })

  return { postgres, clickhouse }
}

async function runPostgresCompatibility(input: {
  migrationUrl: string
  baseDir: string
  headDir: string
}): Promise<{ freshApplied: number; upgradeApplied: number }> {
  assertLoopbackPostgres(input.migrationUrl)
  const token = randomBytes(4).toString("hex")
  const previousName = `eh_prev_${token}`
  const restoredName = `eh_rest_${token}`
  const freshName = `eh_fresh_${token}`

  try {
    await createDatabase(input.migrationUrl, previousName)
    const previous = await connect(
      withDatabase(input.migrationUrl, previousName)
    )
    try {
      await applyPostgresMigrations(previous, input.baseDir)
    } finally {
      await previous.end()
    }

    await cloneDatabaseFromTemplate(
      input.migrationUrl,
      previousName,
      restoredName
    )
    const restored = await connect(
      withDatabase(input.migrationUrl, restoredName)
    )
    let upgradeApplied = 0
    try {
      upgradeApplied = (await applyPostgresMigrations(restored, input.headDir))
        .applied
    } finally {
      await restored.end()
    }

    await createDatabase(input.migrationUrl, freshName)
    const fresh = await connect(withDatabase(input.migrationUrl, freshName))
    let freshApplied = 0
    try {
      freshApplied = (await applyPostgresMigrations(fresh, input.headDir))
        .applied
    } finally {
      await fresh.end()
    }

    return { freshApplied, upgradeApplied }
  } finally {
    await dropDatabase(input.migrationUrl, previousName)
    await dropDatabase(input.migrationUrl, restoredName)
    await dropDatabase(input.migrationUrl, freshName)
  }
}

async function runClickHouseCompatibility(input: {
  clickhouseUrl: string
  baseDir: string
  headDir: string
}): Promise<{ freshApplied: string[]; upgradeApplied: string[] }> {
  await resetClickHouseDatabase(input.clickhouseUrl)
  await migrateClickHouse({
    url: input.clickhouseUrl,
    migrationsDir: input.baseDir,
  })
  const upgrade = await migrateClickHouse({
    url: input.clickhouseUrl,
    migrationsDir: input.headDir,
  })

  await resetClickHouseDatabase(input.clickhouseUrl)
  const fresh = await migrateClickHouse({
    url: input.clickhouseUrl,
    migrationsDir: input.headDir,
  })

  return {
    freshApplied: fresh.applied,
    upgradeApplied: upgrade.applied,
  }
}

async function resetClickHouseDatabase(url: string): Promise<void> {
  const admin = createClient({ url })
  try {
    await admin.command({
      query: `DROP DATABASE IF EXISTS ${CLICKHOUSE_DATABASE}`,
    })
    await admin.command({
      query: `CREATE DATABASE ${CLICKHOUSE_DATABASE}`,
    })
  } finally {
    await admin.close()
  }
}

async function createDatabase(
  migrationUrl: string,
  name: string
): Promise<void> {
  const admin = await connect(withDatabase(migrationUrl, MAINTENANCE_DATABASE))
  try {
    await admin.query(`CREATE DATABASE ${quoteIdentifier(name)}`)
  } finally {
    await admin.end()
  }
}

async function cloneDatabaseFromTemplate(
  migrationUrl: string,
  templateName: string,
  name: string
): Promise<void> {
  const admin = await connect(withDatabase(migrationUrl, MAINTENANCE_DATABASE))
  try {
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [templateName]
    )
    await admin.query(
      `CREATE DATABASE ${quoteIdentifier(name)} TEMPLATE ${quoteIdentifier(templateName)}`
    )
  } finally {
    await admin.end()
  }
}

async function dropDatabase(migrationUrl: string, name: string): Promise<void> {
  const admin = await connect(withDatabase(migrationUrl, MAINTENANCE_DATABASE))
  try {
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [name]
    )
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(name)}`)
  } finally {
    await admin.end()
  }
}

async function connect(connectionString: string): Promise<Client> {
  const ssl = sslForDatabaseUrl(connectionString)
  const client = new Client({
    connectionString,
    ...(ssl ? { ssl } : {}),
  })
  await client.connect()
  return client
}

function assertLoopbackPostgres(connectionString: string): void {
  const host = databaseUrlIdentity(connectionString).host
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error(
      `Migration compatibility only runs against loopback Postgres (got ${host}).`
    )
  }
}

function listRelativeFiles(root: string): string[] {
  const files: string[] = []
  walk(root, root, files)
  return files.sort((a, b) => a.localeCompare(b, "en"))
}

function walk(root: string, current: string, files: string[]): void {
  if (!fs.existsSync(current)) {
    return
  }
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const absolute = path.join(current, entry.name)
    if (entry.isDirectory()) {
      walk(root, absolute, files)
      continue
    }
    if (!entry.isFile()) {
      continue
    }
    files.push(path.relative(root, absolute).split(path.sep).join("/"))
  }
}

export function headMigrationDirs(packageRoot = PACKAGE_ROOT): {
  postgres: string
  clickhouse: string
} {
  return {
    postgres: postgresMigrationsDir(packageRoot),
    clickhouse: clickhouseMigrationsDir(packageRoot),
  }
}
