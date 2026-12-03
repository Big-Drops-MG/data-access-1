import { createClient } from "@clickhouse/client"
import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import {
  EMAIL_EVENTS_TABLE,
  RECIPIENT_ACTIVITY_TABLE,
} from "./email-events-schema.js"
import { CLICKHOUSE_DATABASE } from "./env.js"
import { migrateClickHouse } from "./migrate.js"
import { clickhouseMigrationsDir } from "./migrations.js"
import {
  DAILY_SENDING_STATS_TABLE,
  ENGAGEMENT_DAILY_TABLE,
  ENVIRONMENT_DAILY_TABLE,
  LINK_CLICKS_DAILY_TABLE,
} from "./report-tables-schema.js"

const clickhouseUrl = process.env.CLICKHOUSE_URL?.trim()

function utcEventTime(iso: string): string {
  return iso.replace("T", " ").replace("Z", "")
}

function baseEvent(input: {
  eventType: string
  eventTimeUtc: string
  messageId: string
  recipientId: string
  templateVersionId: string
  senderId: string
  sendingDomain: string
  region: string
  linkUrl?: string
  rawPayload: string
}) {
  return {
    event_id: randomUUID(),
    event_type: input.eventType,
    event_time: utcEventTime(input.eventTimeUtc),
    message_id: input.messageId,
    ses_message_id: `ses-${input.eventType}-${randomUUID()}`,
    recipient_id: input.recipientId,
    send_id: null,
    offer_id: null,
    email_type: "promo",
    template_version_id: input.templateVersionId,
    sender_id: input.senderId,
    sending_domain: input.sendingDomain,
    recipient_domain: "example.com",
    provider: "gmail",
    bounce_type: "",
    bounce_subtype: "",
    smtp_status: "",
    smtp_diagnostic: "",
    delay_type: "",
    complaint_type: "",
    link_url: input.linkUrl ?? "",
    user_agent: "Mozilla/5.0",
    client: "apple_mail",
    device_type: "desktop",
    os: "macos",
    country: "US",
    region: input.region,
    is_machine: 0,
    machine_reason: "",
    raw_payload: input.rawPayload,
  }
}

describe.skipIf(!clickhouseUrl)("T-117 ClickHouse ET days and MVs", () => {
  it("buckets DST boundary events into ET days and keeps recipient_activity clean", async () => {
    const url = clickhouseUrl!
    await migrateClickHouse({
      url,
      migrationsDir: clickhouseMigrationsDir(),
    })

    const client = createClient({ url, database: CLICKHOUSE_DATABASE })
    const marker = randomUUID().replace(/-/g, "").slice(0, 12)
    const sendingDomain = `t117-${marker}.invalid`
    const region = `T117-${marker}`
    const linkUrl = `https://example.invalid/t117/${marker}`
    const rawPayload = `{"marker":"${marker}","note":"must-not-reach-recipient-activity"}`
    const templateVersionId = randomUUID()
    const senderId = randomUUID()
    const recipientId = randomUUID()

    const fallBackEvents = [
      {
        label: "before_nov1",
        day: "2026-10-31",
        utc: "2026-11-01T03:59:59.000Z",
      },
      {
        label: "nov1_start",
        day: "2026-11-01",
        utc: "2026-11-01T04:00:00.000Z",
      },
      {
        label: "nov1_ambiguous_earlier",
        day: "2026-11-01",
        utc: "2026-11-01T05:30:00.000Z",
      },
      {
        label: "nov1_ambiguous_later",
        day: "2026-11-01",
        utc: "2026-11-01T06:30:00.000Z",
      },
      {
        label: "nov1_late",
        day: "2026-11-01",
        utc: "2026-11-02T04:30:00.000Z",
      },
      {
        label: "nov2_start",
        day: "2026-11-02",
        utc: "2026-11-02T05:00:00.000Z",
      },
    ] as const

    const springForwardEvents = [
      {
        label: "before_mar8",
        day: "2026-03-07",
        utc: "2026-03-08T04:59:59.000Z",
      },
      {
        label: "mar8_start",
        day: "2026-03-08",
        utc: "2026-03-08T05:00:00.000Z",
      },
      {
        label: "mar8_after_gap",
        day: "2026-03-08",
        utc: "2026-03-08T07:00:00.000Z",
      },
      {
        label: "mar8_late",
        day: "2026-03-08",
        utc: "2026-03-09T03:30:00.000Z",
      },
      {
        label: "mar9_start",
        day: "2026-03-09",
        utc: "2026-03-09T04:00:00.000Z",
      },
    ] as const

    try {
      const rows = []
      for (const sample of [...fallBackEvents, ...springForwardEvents]) {
        const messageId = randomUUID()
        rows.push(
          baseEvent({
            eventType: "sent",
            eventTimeUtc: sample.utc,
            messageId,
            recipientId,
            templateVersionId,
            senderId,
            sendingDomain,
            region,
            rawPayload,
          }),
          baseEvent({
            eventType: "delivered",
            eventTimeUtc: sample.utc,
            messageId,
            recipientId,
            templateVersionId,
            senderId,
            sendingDomain,
            region,
            rawPayload,
          }),
          baseEvent({
            eventType: "open",
            eventTimeUtc: sample.utc,
            messageId,
            recipientId,
            templateVersionId,
            senderId,
            sendingDomain,
            region,
            rawPayload,
          }),
          baseEvent({
            eventType: "click",
            eventTimeUtc: sample.utc,
            messageId,
            recipientId,
            templateVersionId,
            senderId,
            sendingDomain,
            region,
            linkUrl,
            rawPayload,
          })
        )
      }

      await client.insert({
        table: EMAIL_EVENTS_TABLE,
        values: rows,
        format: "JSONEachRow",
      })

      const dayCounts = await client.query({
        query: `
          SELECT
            toString(day) AS day,
            sum(sent) AS sent
          FROM ${DAILY_SENDING_STATS_TABLE} FINAL
          WHERE sending_domain = {domain:String}
          GROUP BY day
          ORDER BY day
        `,
        query_params: { domain: sendingDomain },
        format: "JSONEachRow",
      })
      const sendingByDay = new Map(
        (await dayCounts.json<{ day: string; sent: string }>()).map((row) => [
          row.day,
          Number(row.sent),
        ])
      )

      expect(sendingByDay.get("2026-10-31")).toBe(1)
      expect(sendingByDay.get("2026-11-01")).toBe(4)
      expect(sendingByDay.get("2026-11-02")).toBe(1)
      expect(sendingByDay.get("2026-03-07")).toBe(1)
      expect(sendingByDay.get("2026-03-08")).toBe(3)
      expect(sendingByDay.get("2026-03-09")).toBe(1)

      const engagement = await client.query({
        query: `
          SELECT
            toString(day) AS day,
            sum(opens) AS opens,
            sum(clicks) AS clicks
          FROM ${ENGAGEMENT_DAILY_TABLE} FINAL
          WHERE sending_domain = {domain:String}
            AND is_machine = 0
          GROUP BY day
          ORDER BY day
        `,
        query_params: { domain: sendingDomain },
        format: "JSONEachRow",
      })
      const engagementByDay = new Map(
        (
          await engagement.json<{
            day: string
            opens: string
            clicks: string
          }>()
        ).map((row) => [
          row.day,
          { opens: Number(row.opens), clicks: Number(row.clicks) },
        ])
      )
      expect(engagementByDay.get("2026-11-01")).toEqual({
        opens: 4,
        clicks: 4,
      })
      expect(engagementByDay.get("2026-03-08")).toEqual({
        opens: 3,
        clicks: 3,
      })

      const links = await client.query({
        query: `
          SELECT
            toString(day) AS day,
            sum(clicks) AS clicks
          FROM ${LINK_CLICKS_DAILY_TABLE} FINAL
          WHERE link_url = {url:String}
          GROUP BY day
          ORDER BY day
        `,
        query_params: { url: linkUrl },
        format: "JSONEachRow",
      })
      const linksByDay = new Map(
        (await links.json<{ day: string; clicks: string }>()).map((row) => [
          row.day,
          Number(row.clicks),
        ])
      )
      expect(linksByDay.get("2026-11-01")).toBe(4)
      expect(linksByDay.get("2026-03-08")).toBe(3)

      const environment = await client.query({
        query: `
          SELECT
            toString(day) AS day,
            sum(opens) AS opens,
            sum(clicks) AS clicks
          FROM ${ENVIRONMENT_DAILY_TABLE} FINAL
          WHERE region = {region:String}
            AND is_machine = 0
          GROUP BY day
          ORDER BY day
        `,
        query_params: { region },
        format: "JSONEachRow",
      })
      const environmentByDay = new Map(
        (
          await environment.json<{
            day: string
            opens: string
            clicks: string
          }>()
        ).map((row) => [
          row.day,
          { opens: Number(row.opens), clicks: Number(row.clicks) },
        ])
      )
      expect(environmentByDay.get("2026-11-01")).toEqual({
        opens: 4,
        clicks: 4,
      })
      expect(environmentByDay.get("2026-03-08")).toEqual({
        opens: 3,
        clicks: 3,
      })

      const activityColumns = await client.query({
        query: `
          SELECT name
          FROM system.columns
          WHERE database = {db:String}
            AND table = {table:String}
          ORDER BY name
        `,
        query_params: {
          db: CLICKHOUSE_DATABASE,
          table: RECIPIENT_ACTIVITY_TABLE,
        },
        format: "JSONEachRow",
      })
      const activityColumnNames = (
        await activityColumns.json<{ name: string }>()
      ).map((row) => row.name)
      expect(activityColumnNames).not.toContain("raw_payload")
      expect(activityColumnNames).not.toContain("email")
      expect(activityColumnNames).not.toContain("recipient_email")

      const activity = await client.query({
        query: `
          SELECT *
          FROM ${RECIPIENT_ACTIVITY_TABLE}
          WHERE recipient_id = {recipientId:UUID}
            AND sending_domain = {domain:String}
        `,
        query_params: {
          recipientId,
          domain: sendingDomain,
        },
        format: "JSONEachRow",
      })
      const activityRows = await activity.json<Record<string, unknown>>()
      expect(activityRows.length).toBe(rows.length)
      for (const row of activityRows) {
        expect(Object.hasOwn(row, "raw_payload")).toBe(false)
        const serialized = JSON.stringify(row)
        expect(serialized).not.toContain("@")
        expect(serialized).not.toContain(rawPayload)
        expect(serialized).not.toContain("must-not-reach-recipient-activity")
      }

      const sourcePayload = await client.query({
        query: `
          SELECT count() AS c
          FROM ${EMAIL_EVENTS_TABLE}
          WHERE sending_domain = {domain:String}
            AND event_time >= toDateTime64('2026-11-01 00:00:00.000', 3, 'UTC')
            AND raw_payload = {payload:String}
        `,
        query_params: {
          domain: sendingDomain,
          payload: rawPayload,
        },
        format: "JSONEachRow",
      })
      const sourceCount = Number(
        (await sourcePayload.json<{ c: string }>())[0]?.c ?? 0
      )
      expect(sourceCount).toBe(fallBackEvents.length * 4)
    } finally {
      await client.close()
    }
  }, 90_000)
})
