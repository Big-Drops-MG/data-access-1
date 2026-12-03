import * as Sentry from "@sentry/nextjs"

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config")
    const { registerNode } = await import("./instrumentation.node")
    await registerNode()
    return
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config")
  }
}

type RequestErrorInfo = {
  path: string
  method: string
  headers: Record<string, string | string[] | undefined>
}

export async function onRequestError(
  error: unknown,
  request: RequestErrorInfo,
  ...rest: unknown[]
): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { logUnhandledRequestError } = await import("@/lib/request-error-log")
    logUnhandledRequestError(error, request)

    const { captureWebException } = await import("@/lib/sentry")
    const { resolveRequestId } = await import("@workspace/logger")
    const header =
      request.headers["x-request-id"] ?? request.headers["X-Request-Id"]
    const requestId = resolveRequestId(
      Array.isArray(header) ? header[0] : header
    )
    captureWebException(error, {
      requestId,
      path: request.path,
      method: request.method,
    })
  }

  const captureRequestError = (
    Sentry as unknown as {
      captureRequestError?: (
        error: unknown,
        request: RequestErrorInfo,
        ...args: unknown[]
      ) => void | Promise<void>
    }
  ).captureRequestError

  if (typeof captureRequestError === "function") {
    await captureRequestError(error, request, ...rest)
  }
}
