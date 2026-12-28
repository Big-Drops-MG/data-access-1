import { Blob } from "node:buffer"
import { readFileSync } from "node:fs"
import process from "node:process"
import { URL } from "node:url"
import worker from "../src/index.ts"

if (process.argv[2] !== "--env=dev") {
  throw new Error("Pass --env=dev to submit one synthetic report to Dev")
}

const marker = `synthetic-${Date.now()}`
const raw = readFileSync(
  new URL("../../../fixtures/arf-sample.eml", import.meta.url),
  "utf8"
)
  .replace("complaint@", "complaint-dev@")
  .replace("FW: Test offer", `Synthetic ARF ${marker}`)
  .replace("test-send-123", marker)
  .replace("test-123@", `${marker}@`)
  .replace(/\r?\n/g, "\r\n")
const message = new Blob([raw])
await worker.email(
  {
    raw: message.stream(),
    rawSize: message.size,
    setReject(reason) {
      throw new Error(reason)
    },
  },
  {
    HUB_BASE_URL: "https://emailhub-dev.dataaccess1.net",
    FBL_INBOUND_SECRET: process.env.FBL_INBOUND_SECRET,
  }
)
process.stdout.write(
  `Dev accepted (202); check /fbl?tab=complaints for X-EH-ID ${marker}\n`
)
