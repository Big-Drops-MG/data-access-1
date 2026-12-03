# Contributing to Email Hub

How we branch, commit, open PRs, run the stack, and change the database.
For full team process (task states, review matrix, Definition of Done), see the Notion **Developer Rules** page under EmailHub DataAccess1.

## Branch flow (model B)

| Branch | Role                                   |
| ------ | -------------------------------------- |
| `main` | Production-bound                       |
| `dev`  | Integration — all task work lands here |

1. Update `dev`: `git fetch origin && git checkout dev && git pull origin dev`
2. Create a task branch from that tip (never from a stale local branch).
3. Open a PR **into `dev`**.
4. Promote to production with a separate PR: `dev` → `main` (never push `dev` into `main` without a PR).
5. Hotfixes: branch from `main`, PR into `main`, then merge the fix back into `dev`.

Never commit directly to `main` or `dev`. Delete the task branch after merge.

## Branch naming

```text
<type>/T-###-short-kebab-name
```

| Type      | Use for                                |
| --------- | -------------------------------------- |
| `feature` | New behaviour                          |
| `fix`     | Bug fix                                |
| `chore`   | Tooling, dependencies, config          |
| `docs`    | Documentation only                     |
| `test`    | Tests only                             |
| `hotfix`  | Urgent Prod fix (branched from `main`) |

Examples: `feature/T-012-hmac-middleware`, `fix/T-087-dst-day-boundary`, `docs/T-018-contributing-handbook`.

Rules: lowercase, hyphens only, no spaces or underscores, keep the name short. One task per branch.

## Commits

Conventional Commits with the task id as the scope:

```text
<type>(T-###): <summary>
```

Types: `feat`, `fix`, `chore`, `docs`, `test`, `refactor`, `perf`, `ci`, `build`.

Examples:

```text
feat(T-012): add HMAC verification middleware
fix(T-087): handle DST change day in ET helper
docs(T-018): add CONTRIBUTING and dev handbook
```

- Imperative summary ("add", not "added"), ≤72 characters, no trailing period.
- One logical change per commit; do not mix formatting with behaviour.
- Never commit secrets, `.env` files, or real recipient emails.
- Husky `commit-msg` runs commitlint — fix the message; do not bypass hooks.

## Pull requests

**Title:** prefer `feat(T-012): add HMAC verification middleware` (matches the squash commit). Include the task id.

**Base:**

- Task work → `dev`
- Release → `main` (compare `dev`), title like `Release: promote dev to main (YYYY-MM-DD)`
- Hotfix → `main`, then follow up into `dev`

**Size:** under **400 changed lines**, excluding lockfiles and generated files. Split larger work.

**Rules:**

- One task per PR into `dev`.
- CI green before requesting review.
- Do not merge your own PR.
- Resolve every review comment before merge.
- Squash merge only.
- Keep the branch updated with **merge** from `dev` (do not rebase shared review history unless the team asks).

**Security scanning (SD#14.8):** PRs run `pnpm audit --audit-level=high` and a Trivy image scan that fails on **critical** findings (workflow [`.github/workflows/security.yml`](.github/workflows/security.yml)). Deploy re-scans the pushed GHCR image the same way. Dependabot opens weekly grouped update PRs into `dev` ([`.github/dependabot.yml`](.github/dependabot.yml)). A failing scan blocks merge unless an exception is logged in SD#17.

Use the PR template in [`.github/pull_request_template.md`](.github/pull_request_template.md).

### Referencing System Design (SD) pages

In the PR body under **Task**:

```text
T-012 · HMAC verification middleware
SD reference: SD#12.7, SD#15.6
```

- Cite the SD section numbers that the change implements or touches.
- Link the Notion Doc Index / SD page when useful.
- If the code must differ from an SD page, update that SD page in the same week and log the change in **SD#17**.

## Local stack

Prerequisites: Node.js 24 LTS, pnpm 11+.

### Install and quality checks

```bash
pnpm install
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
```

Coverage and integration tests: `pnpm test:coverage`, `pnpm test:int` (see root [README.md](README.md)). `pnpm test:int` migrates one Postgres template and gives each Vitest worker a copy.

### Dependencies (Docker)

From the repo root:

```bash
docker compose -f docker-compose.dev.yml up -d
```

| Service    | Ports                          | Notes                                                                                            |
| ---------- | ------------------------------ | ------------------------------------------------------------------------------------------------ |
| Postgres   | host `5433` → container `5432` | Postgres 18 (native `uuidv7()`). Owner `emailhub`. App role `emailhub_app`. Password `emailhub`. |
| Redis      | `6379`                         | Password: `emailhub`                                                                             |
| ClickHouse | `8123` (HTTP), `9000` (native) |                                                                                                  |
| Mailpit    | `1025` (SMTP), `8025` (UI)     | Local mail catcher                                                                               |

### App env

Copy and edit the app env (Drizzle reads this file only — not a root `.env`):

```bash
cp apps/email-hub/.env.example apps/email-hub/.env
```

Default local database URLs. `DATABASE_URL` is the app role. `DATABASE_MIGRATION_URL` is the owner login used by migrations:

```text
DATABASE_URL=postgresql://emailhub_app:emailhub@127.0.0.1:5433/emailhub
DATABASE_MIGRATION_URL=postgresql://emailhub:emailhub@127.0.0.1:5433/emailhub
```

Then:

```bash
pnpm dev
```

## Database migrations (Postgres / Drizzle)

Schema changes ship only as Drizzle migrations under `packages/db`. Never edit a migration that is already merged — add a new one.

1. Change schema TypeScript under `packages/db/src/schema/`.
2. Ensure `apps/email-hub/.env` sets `DATABASE_URL` (app role) and `DATABASE_MIGRATION_URL` (owner). When the same variable is also set in the process environment, the two values must match.
3. From **`packages/db`** (required — paths are relative to that package):

   ```bash
   pnpm --filter @workspace/db db:generate
   pnpm --filter @workspace/db db:migrate
   ```

   Or `cd packages/db` then `pnpm db:generate` / `pnpm db:migrate`.
   `db:migrate` applies the Postgres migrations, grants `emailhub_app` (insert and select only on `audit_log`), then the ClickHouse runner.

   Dev catalog data is separate from migrate. `pnpm --filter @workspace/db db:seed` inserts missing categories, frequency rules, one offer, and sample recipients from `packages/db/seed/email-catalog.v1.json` without overwriting local edits. It only runs when `DATABASE_URL` points at a loopback host. Non-dev environments can reconcile the same catalog with `pnpm --filter @workspace/db db:seed-catalog` (attributes rows to an active admin; optional `CATALOG_SEED_ACTOR_EMAIL`).

4. Commit the SQL under `packages/db/drizzle/`, snapshots under `packages/db/drizzle/meta/`, and schema sources together.
5. Migrations must stay backward compatible with the previous app version. CI runs `pnpm --filter @workspace/db db:migration-compatibility` (fresh empty DB + upgrade from a clone of the PR base schema). Never edit or delete a shipped migration.

ClickHouse DDL lives under `packages/db/clickhouse/` as numbered files (`0001_….sql`). Ensure `apps/email-hub/.env` has `CLICKHOUSE_URL`. Run ClickHouse alone with `pnpm --filter @workspace/db db:ch:migrate`. Never rewrite a shipped migration.

## Quick reference

| Item           | Format / rule                                                                     |
| -------------- | --------------------------------------------------------------------------------- |
| Branch         | `feature/T-012-hmac-middleware`                                                   |
| Commit         | `feat(T-012): add HMAC verification middleware`                                   |
| PR into        | `dev` (tasks); `main` only for release / hotfix                                   |
| PR size        | under 400 lines (excl. lockfile / generated)                                      |
| SD in PR       | `SD reference: SD#12.7`                                                           |
| Local services | `docker compose -f docker-compose.dev.yml up -d`                                  |
| Server stack   | `docker-compose.yml` (+ `docker-compose.dev-server.yml` on Dev); see below        |
| Migrate        | `pnpm --filter @workspace/db db:migrate` (Postgres + ClickHouse)                  |
| Prod image     | `docker build -t emailhub:local .` then run web default CMD or `node apps/worker` |

### Server Compose (droplet / Coolify)

Root `docker-compose.yml` is the Dev/Prod host stack (SD#13.2): Caddy (only published ports 80/443), web, worker, Postgres, ClickHouse, Redis, Alloy. Volumes live under `/data/...`. Copy `.env.compose.example` to `.env.compose` on the host (mode 600) or inject the same keys in Coolify.

Grafana Cloud shipping (SD#13.9 / SD#15.1 / SD#15.4, T-114): Alloy uses the `GRAFANA_CLOUD_*` push URLs/token in `.env.compose`. After those values exist, apply uptime checks + alert rules once with `node deploy/grafana/apply.mts --apply` (needs `GRAFANA_CLOUD_URL`, `GRAFANA_CLOUD_SERVICE_TOKEN`, `ADMIN_EMAILS`, and `GRAFANA_SM_ACCESS_TOKEN` for Synthetic Monitoring). Dry-run validation: `node deploy/grafana/apply.mts`. Done When: stop Redis on Dev; `/api/ready` fails; Admin email within ~5 minutes.

App container secrets (SD#11.11) belong in Coolify encrypted env. Use `deploy/coolify-app-env.example` as the checklist. Set `EMAILHUB_ENV=dev` on Dev (SMTP/Mailpit allowed) and `EMAILHUB_ENV=prod` on Prod (`MAIL_TRANSPORT=ses`, do not set `E2E`). Missing or invalid env stops web/worker boot with a clear message (`loadServerEnv`).

Seed inbox accounts (SD#11.10 / T-120): load IMAP credentials with `pnpm ops:seed-accounts -- packages/shared/seed/seed-accounts.example.json` (copy and fill real app passwords first). Values are encrypted with `APP_ENCRYPTION_KEY` into `seed_account.credential_ref`. The worker `seed-placement-check` job (every 30 min) reads inbox/spam for the last 24 h and writes `seed_placement_result`.

```bash
# Prod droplet
docker compose --env-file .env.compose up -d

# Dev droplet (adds Mailpit on the internal network only)
docker compose -f docker-compose.yml -f docker-compose.dev-server.yml --env-file .env.compose up -d
```

Do not publish Postgres/Redis/ClickHouse ports on the droplet. Laptop local deps stay on `docker-compose.dev.yml`.

### Deploy workflow (GHCR + Coolify)

`.github/workflows/deploy.yml` (SD#13.6 / T-035):

| Trigger             | Deploys                                                      |
| ------------------- | ------------------------------------------------------------ |
| Push to `dev`       | **Dev only** (Environment `development`)                     |
| Push to `main`      | **Prod only** (Environment `production`, required reviewers) |
| `workflow_dispatch` | Same as the branch you run it from                           |

1. Build and push `ghcr.io/<owner>/<repo>:<git-sha>` (and `:<branch>`) for `linux/arm64` on a native ARM runner; fail if the arm64 image exceeds 400 MiB. Newer `dev` deploys cancel an in-flight Dev deploy; `main` does not cancel.
2. Migrate (`pnpm --filter @workspace/db db:migrate`), then SSH to the droplet (`deploy/ci-pin-coolify-app-image.sh`) to write plaintext `APP_IMAGE` in `.env.compose`, PATCH Coolify `/envs` (Laravel-encrypted), and `POST` deploy with `force=true`. Do not raw-SQL plaintext into Coolify `environment_variables` — that breaks `/envs` with `DecryptException`.
3. Unfinished work stays on `dev` → Dev. Promote `dev` → `main` only for a Prod release.

Create GitHub Environments **`development`** and **`production`**. Configure these repository secrets (and environment secrets where noted):

| Secret                                                                      | Purpose                                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `COOLIFY_TOKEN`                                                             | Coolify API token (used on-host via SSH for deploy POST)                                   |
| `COOLIFY_DEV_APP_UUID` / `COOLIFY_PROD_APP_UUID`                            | Application UUIDs in Coolify                                                               |
| `HETZNER_SSH_HOST`                                                          | Droplet host/IP for migrate tunnels + Coolify APP_IMAGE pin / deploy                       |
| `HETZNER_SSH_USER`                                                          | SSH user (usually `root`)                                                                  |
| `HETZNER_SSH_KEY`                                                           | Private key PEM for that user (deploy-only key preferred)                                  |
| `GHCR_PULL_TOKEN`                                                           | PAT with `read:packages` for `docker login ghcr.io` on the droplet (Coolify compose pulls) |
| `DEV_DATABASE_URL` / `DEV_DATABASE_MIGRATION_URL` / `DEV_CLICKHOUSE_URL`    | Dev migrate (Environment `development`) — `127.0.0.1:15432` / `:18123` via SSH tunnel      |
| `PROD_DATABASE_URL` / `PROD_DATABASE_MIGRATION_URL` / `PROD_CLICKHOUSE_URL` | Prod migrate (Environment `production`) — same localhost tunnel ports                      |
| `SENTRY_AUTH_TOKEN` (optional repository secret)                            | Uploads source maps during the GHCR image build (SD#15.8)                                  |

Optional repository variables for Sentry: `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`. Coolify app env still needs runtime `SENTRY_DSN` / `SENTRY_RELEASE` (release defaults to the image git sha from the build).

Compose apps use `APP_IMAGE=ghcr.io/<owner>/<repo>:<sha>`. Migrate jobs open an SSH tunnel to droplet container IPs (`deploy/ci-tunnel-hetzner-dbs.sh`) and expect migrate secrets to use `127.0.0.1:15432` (Postgres) and `127.0.0.1:18123` (ClickHouse). Do not publish DB ports on the droplet firewall.

Hetzner notes:

- Coolify API is localhost-only; Deploy SSHs with `HETZNER_SSH_*` and calls it on the host.
- Droplet is **arm64** — deploy publishes `linux/arm64` only (native ARM GitHub runner; no QEMU).
- On the host, `docker login ghcr.io` with `GHCR_PULL_TOKEN` (`read:packages`) so Coolify compose can pull private images.
- This org has **deploy keys disabled**. Prefer a Coolify GitHub App, or keep compose start scripts under `/opt/emailhub(-dev)/coolify-up.sh` (current Hetzner cutover) so Deploy does not depend on cloning. Do not embed PATs in `git_repository` URLs.
- Never SQL-insert a PEM into Coolify `private_keys` — Coolify encrypts with `APP_KEY`; plaintext rows cause `DecryptException: The payload is invalid` on Deploy. Fix with `deploy/hetzner-fix-coolify-git-key-decrypt.sh` on the droplet (detaches `private_key_id`, keeps `coolify-up`). Add keys only via Coolify UI if ever required.
- Server helper: `deploy/hetzner-coolify-ghcr-cutover.sh` (set `APPLY_OWNERSHIP=1` only after GHCR tags exist and pulls work).

### Droplet harden (T-009)

Terraform mounts `/data` only. After first key-based SSH login, run [`deploy/harden-droplet.sh`](deploy/harden-droplet.sh) (see [`deploy/README-hardening.md`](deploy/README-hardening.md)): SSH key-only, fail2ban, unattended-upgrades (Sunday 04:00 ET reboot), Docker, Coolify on localhost via tunnel. Set `ssh_allowed_cidrs` in each env `terraform.tfvars` to office IPs from P21 — world-open CIDRs are rejected by Terraform validation.

More index links: [docs/README.md](docs/README.md).
