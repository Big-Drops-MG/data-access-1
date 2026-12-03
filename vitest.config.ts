import { defineConfig } from "vitest/config"

/**
 * Root Vitest projects + coverage (T-013 / SD#16.1, SD#16.5).
 * Unit: `*.test.ts` (excludes `*.int.test.ts` via project configs).
 * Integration: `pnpm test:int` → vitest.int.config.ts.
 */
export default defineConfig({
  test: {
    // The render worker's 5s deadline includes process startup. Running the
    // emails and worker projects at the same time makes that startup exceed 5s.
    maxWorkers: 1,
    projects: ["packages/*/vitest.config.ts", "apps/*/vitest.config.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "html", "lcov"],
      reportsDirectory: "./coverage",
      include: [
        "packages/shared/src/**/*.{ts,tsx}",
        "apps/worker/src/**/*.{ts,tsx}",
        "apps/email-hub/src/lib/**/*.{ts,tsx}",
        "apps/email-hub/src/app/api/**/*.{ts,tsx}",
      ],
      exclude: [
        "**/*.{test,spec,int.test}.{ts,tsx}",
        "**/index.ts",
        "**/*.d.ts",
        "**/node_modules/**",
        "**/dist/**",
        "**/.next/**",
        // Browser-only helper; not unit-tested in Node.
        "apps/email-hub/src/lib/tokens.ts",
        // Browser Better Auth client (needs DOM / React).
        "apps/email-hub/src/lib/auth-client.ts",
        // Better Auth factory + Next catch-all: need DB/runtime; policy is unit-tested in auth-gates.
        "apps/email-hub/src/lib/auth/server.ts",
        "apps/email-hub/src/lib/auth/auth.ts",
        "apps/email-hub/src/app/api/auth/**",
        // Better Auth middleware glue; lockout rules covered in two-factor-policy / lockout tests.
        "apps/email-hub/src/lib/auth/two-factor-hooks.ts",
        // Client hook (Next router + React state); URL helpers covered in url-state tests.
        "apps/email-hub/src/lib/data-table/use-data-table-url-state.ts",
        // Integration-test SNS fixture. The coverage job does not run *.int.test.ts.
        "apps/email-hub/src/lib/ses-webhook-test-signature.ts",
        // Playwright login harness. The coverage job does not run test:e2e.
        "apps/email-hub/src/lib/e2e/**",
        "apps/email-hub/src/app/api/e2e/**",
        // Ops CLI entrypoints; logic covered in privacy / requeue / reset-2fa / load-test tests.
        "packages/shared/src/privacy-*-cli.ts",
        "packages/shared/src/requeue-queued-cli.ts",
        "packages/shared/src/reset-2fa-cli.ts",
        "packages/shared/src/release-smoke-cli.ts",
        "packages/shared/src/seed-accounts-load-cli.ts",
        "packages/shared/src/load-test-cli.ts",
      ],
      thresholds: {
        // packages/shared — 90%
        "packages/shared/**": {
          lines: 90,
          functions: 90,
          branches: 90,
          statements: 90,
        },
        // apps/worker — 80%
        "apps/worker/**": {
          lines: 80,
          functions: 80,
          branches: 80,
          statements: 80,
        },
        // web server (email-hub lib + API routes) — 80%
        "apps/email-hub/**": {
          lines: 80,
          functions: 80,
          branches: 80,
          statements: 80,
        },
      },
    },
  },
})
