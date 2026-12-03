import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import { clickhouseMigrationsDir } from "./clickhouse/migrations.js"
import {
  assertShippedMigrationsUnchanged,
  postgresMigrationsDir,
  runMigrationCompatibility,
} from "./migration-compatibility.js"
import { readPostgresMigrations } from "./postgres-migrate.js"
import { resolveTestDatabaseUrls } from "./test-database.js"

const clickhouseUrl = process.env.CLICKHOUSE_URL?.trim()
const temps: string[] = []

afterEach(() => {
  for (const dir of temps.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function copyTree(source: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyTree(from, to)
      continue
    }
    fs.copyFileSync(from, to)
  }
}

describe.skipIf(!clickhouseUrl)("T-118 migration compatibility", () => {
  it("migrates empty DBs and upgrades a restored previous-release schema", async () => {
    const urls = resolveTestDatabaseUrls()
    if (!urls) {
      throw new Error("DATABASE_URL / DATABASE_MIGRATION_URL required")
    }

    const headPostgres = postgresMigrationsDir()
    const headClickhouse = clickhouseMigrationsDir()
    const migrations = readPostgresMigrations(headPostgres)
    expect(migrations.length).toBeGreaterThan(1)

    const staging = fs.mkdtempSync(
      path.join(os.tmpdir(), "emailhub-mig-compat-int-")
    )
    temps.push(staging)
    const basePostgres = path.join(staging, "drizzle")
    const baseClickhouse = path.join(staging, "clickhouse")
    copyTree(headPostgres, basePostgres)
    copyTree(headClickhouse, baseClickhouse)

    const last = migrations[migrations.length - 1]
    if (!last) {
      throw new Error("expected at least one postgres migration")
    }
    fs.rmSync(path.join(basePostgres, `${last.tag}.sql`))
    const journalPath = path.join(basePostgres, "meta", "_journal.json")
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: { tag: string }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.tag !== last.tag)
    fs.writeFileSync(journalPath, `${JSON.stringify(journal, null, 2)}\n`)

    expect(() =>
      assertShippedMigrationsUnchanged(basePostgres, headPostgres)
    ).not.toThrow()

    const result = await runMigrationCompatibility({
      migrationUrl: urls.migrationUrl,
      clickhouseUrl: clickhouseUrl!,
      basePostgresDir: basePostgres,
      headPostgresDir: headPostgres,
      baseClickhouseDir: baseClickhouse,
      headClickhouseDir: headClickhouse,
    })

    expect(result.postgres.upgradeApplied).toBe(1)
    expect(result.postgres.freshApplied).toBe(migrations.length)
  }, 120_000)

  it("fails when a restored schema meets a breaking migration", async () => {
    const urls = resolveTestDatabaseUrls()
    if (!urls) {
      throw new Error("DATABASE_URL / DATABASE_MIGRATION_URL required")
    }

    const headPostgres = postgresMigrationsDir()
    const headClickhouse = clickhouseMigrationsDir()
    const migrations = readPostgresMigrations(headPostgres)
    const last = migrations[migrations.length - 1]
    if (!last) {
      throw new Error("expected at least one postgres migration")
    }

    const staging = fs.mkdtempSync(
      path.join(os.tmpdir(), "emailhub-mig-break-")
    )
    temps.push(staging)
    const basePostgres = path.join(staging, "drizzle-base")
    const brokenHead = path.join(staging, "drizzle-broken")
    const baseClickhouse = path.join(staging, "clickhouse")
    copyTree(headPostgres, basePostgres)
    copyTree(headPostgres, brokenHead)
    copyTree(headClickhouse, baseClickhouse)

    fs.rmSync(path.join(basePostgres, `${last.tag}.sql`))
    const baseJournalPath = path.join(basePostgres, "meta", "_journal.json")
    const baseJournal = JSON.parse(
      fs.readFileSync(baseJournalPath, "utf8")
    ) as {
      entries: { tag: string; when: number; breakpoints: boolean }[]
    }
    baseJournal.entries = baseJournal.entries.filter(
      (entry) => entry.tag !== last.tag
    )
    fs.writeFileSync(
      baseJournalPath,
      `${JSON.stringify(baseJournal, null, 2)}\n`
    )

    const brokenTag = "0099_breaking_drop_user"
    const brokenWhen = Date.now()
    fs.writeFileSync(
      path.join(brokenHead, `${brokenTag}.sql`),
      `DROP TABLE "user";\n`
    )
    const brokenJournalPath = path.join(brokenHead, "meta", "_journal.json")
    const brokenJournal = JSON.parse(
      fs.readFileSync(brokenJournalPath, "utf8")
    ) as {
      entries: {
        idx: number
        version: string
        when: number
        tag: string
        breakpoints: boolean
      }[]
    }
    brokenJournal.entries = brokenJournal.entries.filter(
      (entry) => entry.tag !== last.tag
    )
    fs.rmSync(path.join(brokenHead, `${last.tag}.sql`))
    brokenJournal.entries.push({
      idx: brokenJournal.entries.length,
      version: "7",
      when: brokenWhen,
      tag: brokenTag,
      breakpoints: true,
    })
    fs.writeFileSync(
      brokenJournalPath,
      `${JSON.stringify(brokenJournal, null, 2)}\n`
    )

    await expect(
      runMigrationCompatibility({
        migrationUrl: urls.migrationUrl,
        clickhouseUrl: clickhouseUrl!,
        basePostgresDir: basePostgres,
        headPostgresDir: brokenHead,
        baseClickhouseDir: baseClickhouse,
        headClickhouseDir: baseClickhouse,
      })
    ).rejects.toThrow(/migration|depend|cannot|violat|user/i)
  }, 120_000)
})
