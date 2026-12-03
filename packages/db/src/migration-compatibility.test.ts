import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import { assertShippedMigrationsUnchanged } from "./migration-compatibility.js"

const temps: string[] = []

afterEach(() => {
  for (const dir of temps.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `emailhub-${label}-`))
  temps.push(dir)
  return dir
}

describe("assertShippedMigrationsUnchanged", () => {
  it("allows identical trees and new head-only files", () => {
    const base = tempDir("base")
    const head = tempDir("head")
    fs.writeFileSync(path.join(base, "0001_a.sql"), "select 1;")
    fs.writeFileSync(path.join(head, "0001_a.sql"), "select 1;")
    fs.writeFileSync(path.join(head, "0002_b.sql"), "select 2;")
    expect(() => assertShippedMigrationsUnchanged(base, head)).not.toThrow()
  })

  it("rejects edited shipped migrations", () => {
    const base = tempDir("base-edit")
    const head = tempDir("head-edit")
    fs.writeFileSync(path.join(base, "0001_a.sql"), "select 1;")
    fs.writeFileSync(path.join(head, "0001_a.sql"), "select 2;")
    expect(() => assertShippedMigrationsUnchanged(base, head)).toThrow(
      /Shipped migration edited/
    )
  })

  it("rejects removed shipped migrations", () => {
    const base = tempDir("base-rm")
    const head = tempDir("head-rm")
    fs.writeFileSync(path.join(base, "0001_a.sql"), "select 1;")
    expect(() => assertShippedMigrationsUnchanged(base, head)).toThrow(
      /Shipped migration removed/
    )
  })
})
