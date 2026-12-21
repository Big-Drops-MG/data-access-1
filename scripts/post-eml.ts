import { createHmac } from "node:crypto"
import { readFileSync } from "node:fs"

const filePath = process.argv[2]?.trim()
const secret = process.env.FBL_INBOUND_SECRET?.trim()
const baseUrl = process.env.EMAILHUB_URL?.trim().replace(/\/+$/, "")

if (!filePath) {
  process.stderr.write("Usage: post-eml.ts <path-to-eml>\n")
  process.exit(1)
}
if (!secret) {
  process.stderr.write("FBL_INBOUND_SECRET is required\n")
  process.exit(1)
}
if (!baseUrl) {
  process.stderr.write("EMAILHUB_URL is required\n")
  process.exit(1)
}

const body = readFileSync(filePath)
const ts = Date.now().toString()
const sig = createHmac("sha256", secret)
  .update(`${ts}.`)
  .update(body)
  .digest("hex")

const res = await fetch(`${baseUrl}/api/ext/fbl/inbound`, {
  method: "POST",
  headers: {
    "content-type": "message/rfc822",
    "x-timestamp": ts,
    "x-signature": sig,
  },
  body,
})

const text = await res.text()
process.stdout.write(`${res.status} ${text}\n`)
if (!res.ok) {
  process.exit(1)
}
