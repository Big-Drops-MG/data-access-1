import type { ErrorEvent, EventHint } from "@sentry/nextjs"
import {
  resolveSentryEnvironment,
  resolveSentryRelease,
  sanitizeSentryEvent,
  shouldIgnoreSentryError,
} from "@workspace/shared/client"

export const SENTRY_TRACES_SAMPLE_RATE = 0.1

export type SentryService = "web" | "worker"

export function buildSentryOptions(service: SentryService) {
  const dsn = process.env.SENTRY_DSN?.trim() || undefined
  const environment = resolveSentryEnvironment()
  const release = resolveSentryRelease()

  return {
    dsn,
    enabled: Boolean(dsn),
    environment,
    release,
    tracesSampleRate: SENTRY_TRACES_SAMPLE_RATE,
    sendDefaultPii: false,
    integrations: [] as never[],
    beforeSend(event: ErrorEvent, hint: EventHint) {
      if (
        shouldIgnoreSentryError(
          hint.originalException ?? hint.syntheticException
        )
      ) {
        return null
      }
      const sanitized = sanitizeSentryEvent(event)
      if (!sanitized) {
        return null
      }
      sanitized.tags = {
        ...(sanitized.tags ?? {}),
        service,
      }
      return sanitized
    },
  }
}
