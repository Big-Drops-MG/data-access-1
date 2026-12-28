# Cloudflare FBL intake worker

Receives mail via Cloudflare Email Routing and sends the exact MIME bytes to
`POST /api/ext/fbl/inbound`. The Hub verifies HMAC-SHA256 over the millisecond
timestamp, a period, and the original bytes. Only 202 means queued, not parsed.
`/api/ext/webhooks/fbl` is a separate legacy bearer endpoint, not the FBL Inbox.

Do **not** switch Hub URL with `NODE_ENV`. Cloudflare Workers do not get a reliable
Node-style `NODE_ENV`, and one mailbox can only send to one Worker. Use Wrangler
environments instead (separate Worker scripts + vars).

| Env          | Worker name                      | `HUB_BASE_URL`                         | Typical mailbox                     |
| ------------ | -------------------------------- | -------------------------------------- | ----------------------------------- |
| `dev`        | `emailhub-fbl-intake-dev`        | `https://emailhub-dev.dataaccess1.net` | `complaint-dev@fbl.dataaccess1.net` |
| `production` | `emailhub-fbl-intake-production` | `https://emailhub.dataaccess1.net`     | `complaint@fbl.dataaccess1.net`     |

## Setup

1. Enable Email Routing on `fbl.dataaccess1.net` (subdomain OK; keep apex MX if needed).
2. Apply migration 0034, start the Hub and queue consumer, and configure a distinct
   `FBL_INBOUND_SECRET` on each Hub. Set the matching secret on its Worker.
   Confirm which script is bound before deploying. A manually configured Worker
   using `EMAILHUB_SECRET` needs the new binding before switching code.
   Validate Dev first; production requires a separate release.

```powershell
cd infra/cloudflare-fbl-worker
npx wrangler secret put FBL_INBOUND_SECRET --env dev
npx wrangler deploy --env dev
```

3. Routing rules:
   - Dev tests: `complaint-dev@fbl.dataaccess1.net` → Worker `emailhub-fbl-intake-dev`
   - Real FBL (Yahoo): `complaint@fbl.dataaccess1.net` → Worker `emailhub-fbl-intake-production`
4. From the repo root with Node 24, run `node --env-file=apps/email-hub/.env infra/cloudflare-fbl-worker/scripts/smoke-hub.mjs --env=dev`.
   This submits one synthetic Yahoo-format report from the local Worker to Dev.
   Look up the printed marker in `/fbl?tab=complaints`; it must remain unsuppressed.
   Separately send ordinary mail to the Dev mailbox to check the actual routing rule.
   Before changing production, verify the complaint policy and any legacy DSN/JMRP consumers.

Gmail reports aggregate rates through Postmaster, not via this mailbox.
SES complaint events still use SNS → `/api/ext/webhooks/ses`.
