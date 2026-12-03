import { readFile } from "node:fs/promises"

import { getDb, getPool } from "@workspace/db/client"

import { readAppEncryptionKeyFromEnv } from "./app-encryption.js"
import { isAppError } from "./errors.js"
import {
  loadSeedAccounts,
  parseSeedAccountsFile,
} from "./seed-accounts-load.js"

function requireFileArg(argv: string[]): string {
  const path = argv[2]?.trim()
  if (!path) {
    throw new Error(
      "Usage: pnpm ops:seed-accounts -- <path-to-seed-accounts.json>"
    )
  }
  return path
}

const filePath = requireFileArg(process.argv)

try {
  const raw = await readFile(filePath, "utf8")
  const entries = parseSeedAccountsFile(raw)
  const encryptionKey = readAppEncryptionKeyFromEnv()
  const result = await loadSeedAccounts(getDb(), entries, { encryptionKey })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} catch (error) {
  if (isAppError(error)) {
    process.stderr.write(`${error.message}\n`)
  } else {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message}\n`)
  }
  process.exitCode = 1
} finally {
  await getPool().end()
}
