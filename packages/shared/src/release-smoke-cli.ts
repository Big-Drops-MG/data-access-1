import { closeClickHouseClient } from "@workspace/db/clickhouse"
import { getDb, getPool } from "@workspace/db/client"
import type { Database } from "@workspace/db/client"

import { findSmokeDeliveryEvent } from "./release-smoke-delivery.js"
import {
  loadActiveSeedAddress,
  readReleaseSmokeConfig,
  runReleaseSmoke,
} from "./release-smoke.js"

let db: Database | undefined

try {
  const config = readReleaseSmokeConfig(process.env)
  const result = await runReleaseSmoke(config, {
    fetch: globalThis.fetch,
    loadSeedAddress: (preferred) => {
      db ??= getDb()
      return loadActiveSeedAddress(db, preferred)
    },
    lookupDelivery: findSmokeDeliveryEvent,
  })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
} finally {
  try {
    await closeClickHouseClient()
  } finally {
    if (db) {
      await getPool().end()
    }
  }
}
