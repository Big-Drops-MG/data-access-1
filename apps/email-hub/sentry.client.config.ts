import * as Sentry from "@sentry/nextjs"
import {
  resolveSentryEnvironment,
  resolveSentryRelease,
  sanitizeSentryEvent,
  shouldIgnoreSentryError,
} from "@workspace/shared/client"

const dsn =
  process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() ||
  process.env.SENTRY_DSN?.trim() ||
  undefined

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  environment:
    process.env.NEXT_PUBLIC_EMAILHUB_ENV?.trim() || resolveSentryEnvironment(),
  release:
    process.env.NEXT_PUBLIC_SENTRY_RELEASE?.trim() || resolveSentryRelease(),
  tracesSampleRate: 0.1,
  sendDefaultPii: false,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 0,
  integrations: [],
  beforeSend(event, hint) {
    if (
      shouldIgnoreSentryError(hint.originalException ?? hint.syntheticException)
    ) {
      return null
    }
    const sanitized = sanitizeSentryEvent(event)
    if (!sanitized) {
      return null
    }
    sanitized.tags = {
      ...(sanitized.tags ?? {}),
      service: "web",
    }
    return sanitized
  },
})
