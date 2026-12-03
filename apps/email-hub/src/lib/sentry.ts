import * as Sentry from "@sentry/nextjs"
import { getRequestId } from "@workspace/logger"
import { shouldIgnoreSentryError } from "@workspace/shared/client"

export {
  SENTRY_TRACES_SAMPLE_RATE,
  buildSentryOptions,
  type SentryService,
} from "./sentry-options"

export function captureWebException(
  error: unknown,
  context: {
    requestId?: string
    path?: string
    method?: string
  } = {}
): void {
  if (shouldIgnoreSentryError(error)) {
    return
  }

  const requestId = context.requestId ?? getRequestId() ?? undefined
  Sentry.withScope((scope) => {
    scope.setTag("service", "web")
    if (requestId) {
      scope.setTag("request_id", requestId)
    }
    if (context.path) {
      scope.setTag("path", context.path)
    }
    if (context.method) {
      scope.setTag("method", context.method)
    }
    Sentry.captureException(error)
  })
}

export async function flushSentry(timeoutMs = 2000): Promise<void> {
  await Sentry.flush(timeoutMs)
}
