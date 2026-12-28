export interface Env {
  /** Hub origin, e.g. https://emailhub-dev.dataaccess1.net */
  HUB_BASE_URL: string
  FBL_INBOUND_SECRET: string
}

type IncomingEmail = {
  raw: ReadableStream<Uint8Array>
  rawSize: number
  setReject(reason: string): void
}

function requireEnv(env: Env): { hubBaseUrl: string; secret: string } {
  const hubBaseUrl = env.HUB_BASE_URL?.trim().replace(/\/$/, "") ?? ""
  const secret = env.FBL_INBOUND_SECRET?.trim() ?? ""
  if (!hubBaseUrl || new URL(hubBaseUrl).protocol !== "https:") {
    throw new Error("HUB_BASE_URL must be an HTTPS origin")
  }
  if (!secret) {
    throw new Error("FBL_INBOUND_SECRET is not configured")
  }
  return { hubBaseUrl, secret }
}

async function sign(secret: string, timestamp: string, body: ArrayBuffer) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const prefix = encoder.encode(`${timestamp}.`)
  const payload = new Uint8Array(prefix.length + body.byteLength)
  payload.set(prefix)
  payload.set(new Uint8Array(body), prefix.length)
  const signature = await crypto.subtle.sign("HMAC", key, payload)
  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")
}

export default {
  async email(message: IncomingEmail, env: Env): Promise<void> {
    const { hubBaseUrl, secret } = requireEnv(env)
    if (message.rawSize > 25 * 1024 * 1024) {
      message.setReject("FBL message exceeds 25 MiB")
      return
    }
    const body = await new Response(message.raw).arrayBuffer()
    const timestamp = String(Date.now())
    const response = await fetch(`${hubBaseUrl}/api/ext/fbl/inbound`, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "message/rfc822",
        "x-timestamp": timestamp,
        "x-signature": await sign(secret, timestamp, body),
      },
      body,
    })

    if (response.status !== 202) {
      throw new Error(`Hub FBL intake failed: ${response.status}`)
    }
  },
}
