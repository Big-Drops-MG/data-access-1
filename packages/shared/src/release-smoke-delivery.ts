import {
  clickhouseQuery,
  emailEventsQualifiedName,
  type ClickHouseQueryParams,
} from "@workspace/db/clickhouse"

import {
  classifySmokeEvent,
  SMOKE_FAILURE_EVENTS,
  type SmokeObservedEvent,
} from "./release-smoke.js"

export const SMOKE_DELIVERY_QUERY = `
SELECT event_type
FROM ${emailEventsQualifiedName()}
WHERE message_id = {messageId:UUID}
  AND event_type IN {eventTypes:Array(String)}
ORDER BY event_type = {delivered:String} DESC, event_time ASC
LIMIT 1
`.trim()

type QueryRows = <T extends Record<string, unknown>>(
  query: string,
  queryParams?: ClickHouseQueryParams
) => Promise<T[]>

export async function findSmokeDeliveryEvent(
  messageId: string,
  query: QueryRows = clickhouseQuery
): Promise<SmokeObservedEvent | null> {
  const rows = await query<{ event_type: string }>(SMOKE_DELIVERY_QUERY, {
    messageId,
    eventTypes: ["delivered", ...SMOKE_FAILURE_EVENTS],
    delivered: "delivered",
  })
  return classifySmokeEvent(rows[0]?.event_type)
}
