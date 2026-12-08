import { AppError } from "@workspace/shared"

import { jsonForRole } from "@/lib/api-response"
import { handler } from "@/lib/handler"
import { requireRecipientsStaffAccess } from "@/lib/recipients/staff-access"
import { importSeedAccountsJson } from "@/lib/seeds/import-service"

async function handlePost(request: Request): Promise<Response> {
  const session = await requireRecipientsStaffAccess(request, "POST")

  const contentType = request.headers.get("content-type") ?? ""
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw AppError.validationFailed([
      {
        path: "file",
        message: "Expected multipart/form-data with a JSON file",
      },
    ])
  }

  const form = await request.formData()
  const file = form.get("file")
  if (!(file instanceof File)) {
    throw AppError.validationFailed([
      { path: "file", message: "JSON file is required" },
    ])
  }

  const result = await importSeedAccountsJson(file, {
    encryptionKey: process.env.APP_ENCRYPTION_KEY ?? "",
  })

  return jsonForRole(session.role, result)
}

export const POST = handler(handlePost)
