import { z } from "zod"

import { uuidSchema } from "@workspace/shared"

import { handler } from "@/lib/handler"
import { emailTypeSchema } from "@/lib/templates/schemas"
import { previewTemplate } from "@/lib/templates/preview"
import { requireTemplatesStaffAccess } from "@/lib/templates/staff-access"
import { parseJsonBody, parseOrThrow } from "@/lib/zod-parse"

export const runtime = "nodejs"

const previewBodySchema = z
  .object({
    subject: z.string().min(1).max(998),
    body_source: z.string().min(1).max(500_000),
    merge_data: z.record(z.string(), z.string()).optional(),
    email_type: emailTypeSchema.optional(),
    offer_id: uuidSchema.nullable().optional(),
    template_id: uuidSchema.nullable().optional(),
  })
  .strict()

async function handlePost(request: Request): Promise<Response> {
  await requireTemplatesStaffAccess(request, "POST")
  const body = parseOrThrow(previewBodySchema, await parseJsonBody(request))

  const result = await previewTemplate({
    subject: body.subject,
    bodySource: body.body_source,
    mergeData: body.merge_data,
    emailType: body.email_type,
    offerId: body.offer_id ?? null,
    templateId: body.template_id ?? null,
  })

  return Response.json(result)
}

export const POST = handler(handlePost)
