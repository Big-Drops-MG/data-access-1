import { drizzle } from "drizzle-orm/node-postgres"
import { Client } from "pg"
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest"

import { sslForDatabaseUrl } from "./connection-policy.js"
import { seedDev } from "./dev-seed.js"
import * as schema from "./schema/index.js"
import {
  cloneMigratedTemplate,
  dropTestDatabase,
  resolveTestDatabaseUrls,
} from "./test-database.js"

const templateName = inject("emailhubTemplateDatabase")

describe.skipIf(templateName.length === 0)("dev seed", () => {
  let migrationUrl = ""
  let scratchName: string | undefined
  let app: Client | undefined

  beforeAll(async () => {
    const urls = resolveTestDatabaseUrls()
    if (!urls) {
      throw new Error("Test database URLs were not configured.")
    }
    migrationUrl = urls.migrationUrl
    const scratch = await cloneMigratedTemplate({
      migrationUrl: urls.migrationUrl,
      applicationUrl: urls.applicationUrl,
      templateName,
      workerId: "dev_seed",
    })
    scratchName = scratch.name
    app = new Client(clientConfig(scratch.applicationUrl))
    await app.connect()
  }, 60_000)

  afterAll(async () => {
    await app?.end()
    if (scratchName) {
      await dropTestDatabase(migrationUrl, scratchName)
    }
  }, 60_000)

  it("inserts the catalog once and leaves later edits in place", async () => {
    if (!app) {
      throw new Error("application connection was not opened")
    }

    const db = drizzle({ client: app, schema })
    const first = await seedDev(db)
    expect(first).toEqual({
      categories: 3,
      frequencyRules: 2,
      offers: 1,
      recipients: 0,
      messages: 0,
      feedbackClassifications: 4,
    })
    expect(await counts(app)).toMatchObject({
      categories: 3,
      frequencyRules: 2,
      offers: 1,
      recipients: 0,
      messages: 0,
      feedbackClassifications: 4,
    })

    await app.query(
      "UPDATE email_category SET name = 'changed' WHERE key = 'thank_you'"
    )
    const second = await seedDev(db)
    expect(second.messages).toBe(0)
    expect(await counts(app)).toMatchObject({
      categories: 3,
      frequencyRules: 2,
      offers: 1,
      recipients: 0,
      messages: 0,
      feedbackClassifications: 4,
    })
    const renamed = await app.query<{ name: string }>(
      "SELECT name FROM email_category WHERE key = 'thank_you'"
    )
    expect(renamed.rows[0]?.name).toBe("changed")

    const rules = await app.query<{ kind: string; category_id: string | null }>(
      "SELECT kind, category_id FROM frequency_rule ORDER BY kind"
    )
    expect(rules.rows).toEqual([
      { kind: "cap", category_id: null },
      { kind: "collision", category_id: null },
    ])
  })
})

async function counts(client: Client): Promise<{
  categories: number
  frequencyRules: number
  offers: number
  recipients: number
  messages: number
  feedbackClassifications: number
}> {
  const result = await client.query<{
    categories: number
    frequency_rules: number
    offers: number
    recipients: number
    messages: number
    feedback_classifications: number
  }>(
    `SELECT
       (SELECT count(*) FROM email_category) AS categories,
       (SELECT count(*) FROM frequency_rule) AS frequency_rules,
       (SELECT count(*) FROM offer) AS offers,
       (SELECT count(*) FROM recipient) AS recipients,
       (SELECT count(*) FROM message) AS messages,
       (SELECT count(*) FROM feedback_classification) AS feedback_classifications`
  )
  const row = result.rows[0]
  if (!row) {
    throw new Error("seed counts were not returned")
  }

  return {
    categories: Number(row.categories),
    frequencyRules: Number(row.frequency_rules),
    offers: Number(row.offers),
    recipients: Number(row.recipients),
    messages: Number(row.messages),
    feedbackClassifications: Number(row.feedback_classifications),
  }
}

function clientConfig(connectionString: string): {
  connectionString: string
  ssl?: { rejectUnauthorized: true }
} {
  const ssl = sslForDatabaseUrl(connectionString)
  return ssl ? { connectionString, ssl } : { connectionString }
}
