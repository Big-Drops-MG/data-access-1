import { getContextLogger } from "@workspace/logger"

import { handleFblInbound } from "@/lib/fbl/inbound"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function POST(req: Request): Promise<Response> {
  try {
    const body = Buffer.from(await req.arrayBuffer())
    return await handleFblInbound({
      timestamp: req.headers.get("x-timestamp"),
      signature: req.headers.get("x-signature"),
      body,
    })
  } catch (error) {
    getContextLogger().error(
      { event: "fbl.inbound.failed", err: error },
      "FBL inbound failed"
    )
    return new Response("internal error", { status: 500 })
  }
}
