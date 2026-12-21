import { z } from "zod"

export type ServerEnvRole = "web" | "worker"

const emptyToUndefined = (value: unknown): unknown => {
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value === "string" && value.trim() === "") {
    return undefined
  }
  return value
}

const requiredString = z.preprocess(
  emptyToUndefined,
  z.string().min(1, "is required")
)

const optionalString = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional()
)

const mailTransportSchema = z.preprocess(
  emptyToUndefined,
  z.enum(["smtp", "ses"]).default("smtp")
)

const e2eSchema = z.preprocess(
  emptyToUndefined,
  z.enum(["1", "true"]).optional()
)

const LOG_LEVELS = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
] as ["fatal", "error", "warn", "info", "debug", "trace", "silent"]

const logLevelSchema = z.preprocess((value) => {
  const next = emptyToUndefined(value)
  if (typeof next !== "string") {
    return "info"
  }
  const lowered = next.toLowerCase()
  return (LOG_LEVELS as readonly string[]).includes(lowered) ? lowered : "info"
}, z.enum(LOG_LEVELS))

const logFormatSchema = z.preprocess(
  (value) => {
    return emptyToUndefined(value) === "pretty" ? "pretty" : "json"
  },
  z.enum(["json", "pretty"])
)

const baseEnvSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    LOG_LEVEL: logLevelSchema,
    LOG_FORMAT: logFormatSchema,
    EMAILHUB_ENV: z.preprocess(
      emptyToUndefined,
      z.enum(["dev", "prod"]).optional()
    ),
    DATABASE_URL: requiredString,
    REDIS_URL: requiredString,
    CLICKHOUSE_URL: requiredString,
    MAIL_TRANSPORT: mailTransportSchema,
    SMTP_HOST: optionalString,
    SMTP_PORT: optionalString,
    SES_REGION: optionalString,
    SES_CONFIGURATION_SET: optionalString,
    SES_MAX_SEND_RATE: optionalString,
    AWS_ACCESS_KEY_ID: optionalString,
    AWS_SECRET_ACCESS_KEY: optionalString,
    CLOUDFLARE_API_TOKEN: optionalString,
    CLOUDFLARE_ZONE_ID: optionalString,
    E2E: e2eSchema,
    SENTRY_DSN: optionalString,
    SENTRY_RELEASE: optionalString,
    NEXT_PUBLIC_SENTRY_DSN: optionalString,
    APP_ENCRYPTION_KEY: optionalString,
    UNSUBSCRIBE_TOKEN_SECRET: requiredString,
    UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS: optionalString,
    BETTER_AUTH_URL: requiredString,
    RECIPIENT_IMPORTS_DIR: optionalString,
    TEMPLATE_ASSETS_S3_BUCKET: optionalString,
    TEMPLATE_ASSETS_S3_REGION: optionalString,
    TEMPLATE_ASSETS_S3_ENDPOINT: optionalString,
    TEMPLATE_ASSETS_S3_ACCESS_KEY_ID: optionalString,
    TEMPLATE_ASSETS_S3_SECRET_ACCESS_KEY: optionalString,
    TEMPLATE_ASSETS_PUBLIC_BASE_URL: optionalString,
    TEMPLATE_ASSETS_DIR: optionalString,
    S3_ENDPOINT: optionalString,
    S3_REGION: optionalString,
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    FBL_WEBHOOK_SECRET: optionalString,
    FBL_INBOUND_SECRET: optionalString,
    EVERFLOW_API_KEY: optionalString,
    EVERFLOW_API_BASE_URL: optionalString,
    OPTIZMO_API_KEY: optionalString,
    OPTIZMO_API_BASE_URL: optionalString,
    OPTIZMO_PUSH_ENABLED: optionalString,
    AROHAA_API_KEY: optionalString,
    AROHAA_API_BASE_URL: optionalString,
    AROHAA_FEEDBACK_SUBMISSIONS_PATH: optionalString,
    DIGITAL_BULLDOGS_API_KEY: optionalString,
    DIGITAL_BULLDOGS_API_BASE_URL: optionalString,
    GOOGLE_POSTMASTER_CLIENT_ID: optionalString,
    GOOGLE_POSTMASTER_CLIENT_SECRET: optionalString,
    GOOGLE_POSTMASTER_REFRESH_TOKEN: optionalString,
    SNDS_KEY: optionalString,
    SNDS_DATA_URL: optionalString,
    SNDS_IP_STATUS_URL: optionalString,
    BLOCKLISTS: optionalString,
    BLOCKLIST_CHECK_IPS: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.MAIL_TRANSPORT === "smtp") {
      if (!env.SMTP_HOST) {
        ctx.addIssue({
          code: "custom",
          path: ["SMTP_HOST"],
          message: "is required when MAIL_TRANSPORT=smtp",
        })
      }
      if (!env.SMTP_PORT) {
        ctx.addIssue({
          code: "custom",
          path: ["SMTP_PORT"],
          message: "is required when MAIL_TRANSPORT=smtp",
        })
      }
    }

    if (env.MAIL_TRANSPORT === "ses") {
      if (!env.SES_REGION) {
        ctx.addIssue({
          code: "custom",
          path: ["SES_REGION"],
          message: "is required when MAIL_TRANSPORT=ses",
        })
      }
      if (!env.SES_MAX_SEND_RATE) {
        ctx.addIssue({
          code: "custom",
          path: ["SES_MAX_SEND_RATE"],
          message: "is required when MAIL_TRANSPORT=ses",
        })
      } else if (!isSesSendRate(env.SES_MAX_SEND_RATE)) {
        ctx.addIssue({
          code: "custom",
          path: ["SES_MAX_SEND_RATE"],
          message: "must be a positive integer when MAIL_TRANSPORT=ses",
        })
      }
    }

    const isProdDeploy =
      env.EMAILHUB_ENV === "prod" ||
      (env.NODE_ENV === "production" && env.EMAILHUB_ENV !== "dev")

    if (isProdDeploy) {
      if (env.MAIL_TRANSPORT !== "ses") {
        ctx.addIssue({
          code: "custom",
          path: ["MAIL_TRANSPORT"],
          message: "must be ses in production (EMAILHUB_ENV=prod)",
        })
      }
      if (env.E2E !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["E2E"],
          message: "must not be set in production",
        })
      }
    }
  })

const webEnvSchema = baseEnvSchema.and(
  z.object({
    BETTER_AUTH_SECRET: requiredString,
    BETTER_AUTH_URL: requiredString,
    GOOGLE_CLIENT_ID: requiredString,
    GOOGLE_CLIENT_SECRET: requiredString,
    ADMIN_EMAILS: optionalString,
  })
)

export type ServerEnv = z.infer<typeof baseEnvSchema>
export type WebServerEnv = z.infer<typeof webEnvSchema>

function isSesSendRate(value: string | undefined): value is string {
  if (value === undefined || !/^[1-9]\d*$/.test(value)) {
    return false
  }
  const rate = Number(value)
  return Number.isSafeInteger(rate) && rate >= 1
}

/** Sends per second for the SES limiter. Undefined when mail is SMTP. */
export function sesSendRatePerSecond(env: {
  MAIL_TRANSPORT: "smtp" | "ses"
  SES_MAX_SEND_RATE?: string
}): number | undefined {
  if (env.MAIL_TRANSPORT !== "ses") {
    return undefined
  }
  if (!isSesSendRate(env.SES_MAX_SEND_RATE)) {
    throw new Error(
      "SES_MAX_SEND_RATE must be a positive integer when MAIL_TRANSPORT=ses"
    )
  }
  return Number(env.SES_MAX_SEND_RATE)
}

export class EnvValidationError extends Error {
  readonly issues: string[]

  constructor(issues: string[]) {
    super(
      `Invalid environment:\n${issues.map((issue) => `- ${issue}`).join("\n")}`
    )
    this.name = "EnvValidationError"
    this.issues = issues
  }
}

function formatZodIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "env"
    return `${path}: ${issue.message}`
  })
}

export function parseServerEnv(
  source: NodeJS.ProcessEnv = process.env,
  role: ServerEnvRole = "worker"
): ServerEnv | WebServerEnv {
  const schema = role === "web" ? webEnvSchema : baseEnvSchema
  const result = schema.safeParse(source)
  if (!result.success) {
    throw new EnvValidationError(formatZodIssues(result.error))
  }
  return result.data
}

let cachedWebEnv: WebServerEnv | undefined
let cachedWorkerEnv: ServerEnv | undefined

export function loadServerEnv(role: "web"): WebServerEnv
export function loadServerEnv(role?: "worker"): ServerEnv
export function loadServerEnv(role: ServerEnvRole): ServerEnv | WebServerEnv
export function loadServerEnv(
  role: ServerEnvRole = "worker"
): ServerEnv | WebServerEnv {
  if (role === "web") {
    if (!cachedWebEnv) {
      cachedWebEnv = parseServerEnv(process.env, "web") as WebServerEnv
    }
    return cachedWebEnv
  }
  if (!cachedWorkerEnv) {
    cachedWorkerEnv = parseServerEnv(process.env, "worker")
  }
  return cachedWorkerEnv
}

export function resetServerEnvCache(): void {
  cachedWebEnv = undefined
  cachedWorkerEnv = undefined
}
