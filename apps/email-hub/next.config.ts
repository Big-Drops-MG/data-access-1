import type { NextConfig } from "next"
import { withSentryConfig } from "@sentry/nextjs/config"

const sentryRelease =
  process.env.SENTRY_RELEASE?.trim() ||
  process.env.GITHUB_SHA?.trim() ||
  undefined
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN?.trim()
const sentryOrg = process.env.SENTRY_ORG?.trim()
const sentryProject = process.env.SENTRY_PROJECT?.trim()
const uploadSourceMaps = Boolean(sentryAuthToken && sentryOrg && sentryProject)

const nextConfig: NextConfig = {
  distDir: process.env.E2E === "1" ? ".next-e2e" : ".next",
  transpilePackages: ["@workspace/ui", "@workspace/shared"],
  experimental: {
    agentUpgrade: "security",
  },
  env: {
    NEXT_PUBLIC_SENTRY_DSN:
      process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() ||
      process.env.SENTRY_DSN?.trim() ||
      "",
    NEXT_PUBLIC_SENTRY_RELEASE: sentryRelease ?? "",
    NEXT_PUBLIC_EMAILHUB_ENV: process.env.EMAILHUB_ENV?.trim() || "",
  },
  serverExternalPackages: [
    "@workspace/db",
    "@workspace/emails",
    "@workspace/logger",
    "@bull-board/api",
    "@bull-board/ui",
    "@bull-board/hono",
    "bullmq",
    "ioredis",
    "mailparser",
    "pg",
    "pino",
  ],
  outputFileTracingIncludes: {
    "/admin/queues": ["./node_modules/@bull-board/ui/**/*"],
    "/admin/queues/[...path]": ["./node_modules/@bull-board/ui/**/*"],
    "/admin/queues/[[...path]]": ["./node_modules/@bull-board/ui/**/*"],
    "/api/templates/preview": [
      "./node_modules/@workspace/emails/**/*",
      "./node_modules/react/**/*",
      "./node_modules/react-dom/**/*",
      "./node_modules/@react-email/**/*",
    ],
    "/api/templates/[id]/publish": [
      "./node_modules/@workspace/emails/**/*",
      "./node_modules/react/**/*",
      "./node_modules/react-dom/**/*",
      "./node_modules/@react-email/**/*",
    ],
    "/api/templates/[id]/versions": [
      "./node_modules/@workspace/emails/**/*",
      "./node_modules/react/**/*",
      "./node_modules/react-dom/**/*",
      "./node_modules/@react-email/**/*",
    ],
    "/api/templates/[id]/test-send": [
      "./node_modules/@workspace/emails/**/*",
      "./node_modules/react/**/*",
      "./node_modules/react-dom/**/*",
      "./node_modules/@react-email/**/*",
    ],
  },
  output: "standalone",
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
        pathname: "/**",
      },
    ],
  },
}

export default withSentryConfig(nextConfig, {
  org: sentryOrg,
  project: sentryProject,
  authToken: sentryAuthToken,
  silent: !uploadSourceMaps,
  widenClientFileUpload: true,
  sourcemaps: uploadSourceMaps
    ? {
        deleteSourcemapsAfterUpload: true,
      }
    : {
        disable: true,
      },
  release: {
    name: sentryRelease,
    create: uploadSourceMaps,
  },
})
