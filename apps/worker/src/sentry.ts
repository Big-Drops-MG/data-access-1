import * as Sentry from "@sentry/node"
import {
  resolveSentryEnvironment,
  resolveSentryRelease,
  sanitizeSentryEvent,
  shouldIgnoreSentryError,
  workerErrorFingerprint,
} from "@workspace/shared"

import type { CaptureWorkerException } from "./job-failure.js"

export const SENTRY_TRACES_SAMPLE_RATE = 0.1

export function initWorkerSentry(): void {
  const dsn = process.env.SENTRY_DSN?.trim() || undefined
  Sentry.init({
    dsn,
    enabled: Boolean(dsn),
    environment: resolveSentryEnvironment(),
    release: resolveSentryRelease(),
    tracesSampleRate: SENTRY_TRACES_SAMPLE_RATE,
    sendDefaultPii: false,
    beforeSend(event, hint) {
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
        service: "worker",
      }
      return sanitized
    },
  })
}

export const captureWorkerException: CaptureWorkerException = (
  error,
  context
) => {
  if (shouldIgnoreSentryError(error)) {
    return
  }

  Sentry.withScope((scope) => {
    scope.setTag("service", "worker")
    scope.setTag("queue", context.queue)
    scope.setTag("job_name", context.jobName)
    if (context.jobId) {
      scope.setTag("job_id", context.jobId)
    }
    if (context.requestId) {
      scope.setTag("request_id", context.requestId)
    }
    scope.setFingerprint(
      workerErrorFingerprint(context.queue, context.jobName, error)
    )
    Sentry.captureException(error)
  })
}

export async function flushWorkerSentry(timeoutMs = 2000): Promise<void> {
  await Sentry.flush(timeoutMs)
}
