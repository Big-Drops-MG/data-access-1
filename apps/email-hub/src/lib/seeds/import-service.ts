import { getDb, type Database } from "@workspace/db/client"
import {
  AppError,
  loadSeedAccounts,
  parseSeedAccountsFile,
} from "@workspace/shared"
import { ZodError } from "zod"

export const SEED_ACCOUNTS_IMPORT_MAX_BYTES = 1024 * 1024

const JSON_CONTENT_TYPES = new Set([
  "application/json",
  "text/json",
  "text/plain",
  "application/octet-stream",
])

function validationFailed(message: string, path = "file"): never {
  throw AppError.validationFailed([{ path, message }])
}

function assertJsonFilename(name: string): void {
  const trimmed = name.trim()
  if (!trimmed || trimmed.includes("/") || trimmed.includes("\\")) {
    validationFailed("Invalid file name")
  }
  if (!trimmed.toLowerCase().endsWith(".json")) {
    validationFailed("Seed accounts file must be a .json file")
  }
}

export type ImportSeedAccountsResult = {
  upserted: number
  addresses: string[]
}

export async function importSeedAccountsJson(
  file: File,
  options: { encryptionKey: string; db?: Database } = {
    encryptionKey: "",
  }
): Promise<ImportSeedAccountsResult> {
  assertJsonFilename(file.name)

  const contentType = (file.type || "").toLowerCase().split(";")[0]?.trim()
  if (contentType && !JSON_CONTENT_TYPES.has(contentType)) {
    validationFailed("Content type must be JSON")
  }

  if (file.size <= 0) {
    validationFailed("File is empty")
  }
  if (file.size > SEED_ACCOUNTS_IMPORT_MAX_BYTES) {
    validationFailed(
      `File must be at most ${SEED_ACCOUNTS_IMPORT_MAX_BYTES} bytes (1 MB)`
    )
  }

  const encryptionKey = options.encryptionKey.trim()
  if (!encryptionKey) {
    throw AppError.internal([
      { path: "APP_ENCRYPTION_KEY", message: "is not configured" },
    ])
  }

  const raw = await file.text()
  let entries
  try {
    entries = parseSeedAccountsFile(raw)
  } catch (error) {
    validationFailed(
      error instanceof Error ? error.message : "Invalid seed accounts JSON"
    )
  }

  if (entries.length === 0) {
    validationFailed("Seed accounts file must include at least one account")
  }

  try {
    return await loadSeedAccounts(options.db ?? getDb(), entries, {
      encryptionKey,
    })
  } catch (error) {
    if (error instanceof ZodError) {
      throw AppError.validationFailed(
        error.issues.map((issue) => ({
          path: issue.path.join(".") || "file",
          message: issue.message,
        }))
      )
    }
    if (
      error instanceof Error &&
      error.message.includes("APP_ENCRYPTION_KEY")
    ) {
      throw AppError.internal([
        { path: "APP_ENCRYPTION_KEY", message: "is not configured" },
      ])
    }
    throw error
  }
}
