import { desc, eq } from "drizzle-orm"

import { templateAsset } from "@workspace/db"
import type { Database, DatabaseTransaction } from "@workspace/db/client"

import { mergeDataFromTemplateAssets } from "./template-asset-alias.js"

export async function loadTemplateAssetMergeData(
  db: Database | DatabaseTransaction,
  templateId: string
): Promise<Record<string, string>> {
  const rows = await db
    .select({
      alias: templateAsset.alias,
      publicUrl: templateAsset.publicUrl,
    })
    .from(templateAsset)
    .where(eq(templateAsset.templateId, templateId))
    .orderBy(desc(templateAsset.createdAt))
    .limit(200)

  return mergeDataFromTemplateAssets(rows)
}
