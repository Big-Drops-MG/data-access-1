import { AppError, isAppError } from "./errors.js"

export type SentryEnvironment = "dev" | "prod" | "test" | "development"

type EnvLike = Record<string, string | undefined>

function readEnv(values?: EnvLike): EnvLike {
  return values ?? (process.env as EnvLike)
}

export function resolveSentryEnvironment(values?: EnvLike): SentryEnvironment {
  const env = readEnv(values)
  const emailhub = env.EMAILHUB_ENV?.trim()
  if (emailhub === "dev" || emailhub === "prod") {
    return emailhub
  }
  if (env.NODE_ENV === "test") {
    return "test"
  }
  if (env.NODE_ENV === "production") {
    return "prod"
  }
  return "development"
}

export function resolveSentryRelease(values?: EnvLike): string | undefined {
  const env = readEnv(values)
  const release =
    env.SENTRY_RELEASE?.trim() ||
    env.GITHUB_SHA?.trim() ||
    env.SOURCE_VERSION?.trim()
  return release || undefined
}

export function shouldIgnoreSentryError(error: unknown): boolean {
  if (isAppError(error) && error.status < 500) {
    return true
  }
  if (error instanceof AppError && error.status < 500) {
    return true
  }
  if (isErrno(error) && error.code === "ECONNRESET") {
    return true
  }
  if (error instanceof Error) {
    const message = error.message.toLowerCase()
    if (message.includes("econnreset")) {
      return true
    }
  }
  return false
}

export function workerErrorFingerprint(
  queue: string,
  jobName: string,
  error: unknown
): string[] {
  return [queue, jobName, errorTypeName(error)]
}

export function errorTypeName(error: unknown): string {
  if (error instanceof Error && error.name.trim() !== "") {
    return error.name
  }
  if (isAppError(error)) {
    return `AppError:${error.code}`
  }
  return typeof error
}

export function sanitizeSentryEvent<T>(event: T): T | null {
  const next = structuredClone(event) as T & {
    request?: Record<string, unknown>
    user?: Record<string, unknown>
    extra?: Record<string, unknown>
    tags?: Record<string, unknown>
  }

  if (next.request && typeof next.request === "object") {
    delete next.request.cookies
    delete next.request.data
    delete next.request.headers
    delete next.request.query_string
    delete next.request.env
  }

  if (next.user && typeof next.user === "object") {
    delete next.user.email
    delete next.user.ip_address
    delete next.user.username
  }

  if (next.extra && typeof next.extra === "object") {
    for (const key of Object.keys(next.extra)) {
      if (isSensitiveKey(key)) {
        delete next.extra[key]
      }
    }
  }

  return next
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase()
  return (
    normalized.includes("password") ||
    normalized.includes("secret") ||
    normalized.includes("token") ||
    normalized.includes("authorization") ||
    normalized.includes("cookie") ||
    normalized.includes("email") ||
    normalized.includes("merge_data") ||
    normalized.includes("body") ||
    normalized.includes("payload")
  )
}

function isErrno(error: unknown): error is Error & { code: string } {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  )
}
