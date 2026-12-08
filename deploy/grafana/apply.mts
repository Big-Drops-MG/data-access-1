/* eslint-disable no-undef, no-console, turbo/no-undeclared-env-vars */
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const APPLY = process.argv.includes("--apply")
const MANIFEST_PATH = join(__dirname, "manifest.json")

function fail(message) {
  console.error(`error: ${message}`)
  process.exit(1)
}

function requireEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) fail(`${name} is required for --apply`)
  return value
}

function parseEmails(raw) {
  return raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
}

function loadManifest() {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"))
  if (!manifest.folder?.uid) fail("manifest.folder.uid missing")
  if (!manifest.contactPoint?.name) fail("manifest.contactPoint.name missing")
  if (!Array.isArray(manifest.syntheticChecks) || manifest.syntheticChecks.length === 0) {
    fail("manifest.syntheticChecks must be a non-empty array")
  }
  if (!Array.isArray(manifest.alertRules) || manifest.alertRules.length === 0) {
    fail("manifest.alertRules must be a non-empty array")
  }
  for (const check of manifest.syntheticChecks) {
    if (!check.job || !check.target || !check.frequencyMs) {
      fail(`synthetic check ${check.key ?? "?"} is incomplete`)
    }
    if (!check.target.endsWith("/api/ready")) {
      fail(`synthetic check ${check.job} target must end with /api/ready`)
    }
    if (check.frequencyMs !== 60_000) {
      fail(`synthetic check ${check.job} frequencyMs must be 60000 (SD#13.9 / SD#15.1)`)
    }
  }
  for (const rule of manifest.alertRules) {
    if (!rule.uid || !rule.title || !rule.expr || !rule.datasource) {
      fail(`alert rule ${rule.uid ?? rule.title ?? "?"} is incomplete`)
    }
    if (!["prometheus", "loki"].includes(rule.datasource)) {
      fail(`alert rule ${rule.uid} has unknown datasource ${rule.datasource}`)
    }
  }
  return manifest
}

async function grafanaFetch(baseUrl, token, path, { method = "GET", body, okStatuses } = {}) {
  const response = await fetch(new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Disable-Provenance": "true",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = { raw: text }
    }
  }
  const allowed = okStatuses ?? [200, 201, 202, 204]
  if (!allowed.includes(response.status)) {
    const detail = typeof json === "object" ? JSON.stringify(json) : text
    fail(`${method} ${path} -> ${response.status}: ${detail}`)
  }
  return json
}

async function resolveDatasourceUid(baseUrl, token, type, overrideEnv) {
  const override = process.env[overrideEnv]?.trim()
  if (override) return override
  const datasources = await grafanaFetch(baseUrl, token, "/api/datasources")
  const match = datasources.find((ds) => ds.type === type && ds.isDefault) ?? datasources.find((ds) => ds.type === type)
  if (!match?.uid) fail(`no Grafana datasource of type ${type}; set ${overrideEnv}`)
  return match.uid
}

function thresholdStep(rule) {
  return {
    refId: "B",
    queryType: "",
    relativeTimeRange: { from: 0, to: 0 },
    datasourceUid: "__expr__",
    model: {
      type: "threshold",
      datasource: { type: "__expr__", uid: "__expr__" },
      conditions: [
        {
          evaluator: {
            type: rule.evaluator?.type ?? "gt",
            params: rule.evaluator?.params ?? [0],
          },
          operator: { type: "and" },
          query: { params: ["A"] },
          reducer: { type: rule.reducer ?? "last", params: [] },
          type: "query",
        },
      ],
      expression: "A",
      refId: "B",
    },
  }
}

function buildAlertRule(rule, folderUid, datasourceUids) {
  const datasourceUid = datasourceUids[rule.datasource]
  const queryType = rule.datasource === "loki" ? "range" : ""
  return {
    uid: rule.uid,
    title: rule.title,
    ruleGroup: rule.group,
    folderUID: folderUid,
    noDataState: rule.noDataState ?? "OK",
    execErrState: rule.execErrState ?? "OK",
    for: rule.for ?? "0s",
    orgId: 1,
    condition: "B",
    annotations: rule.annotations ?? {},
    labels: rule.labels ?? {},
    data: [
      {
        refId: "A",
        queryType,
        relativeTimeRange: { from: 600, to: 0 },
        datasourceUid,
        model: {
          expr: rule.expr,
          refId: "A",
          hide: false,
          intervalMs: 1000,
          maxDataPoints: 43200,
          ...(rule.datasource === "loki"
            ? {
                queryType: "range",
                editorMode: "code",
              }
            : {}),
        },
      },
      thresholdStep(rule),
    ],
  }
}

async function ensureFolder(baseUrl, token, folder) {
  const existing = await grafanaFetch(baseUrl, token, `/api/folders/${folder.uid}`, {
    okStatuses: [200, 404],
  })
  if (existing?.uid) {
    console.log(`folder ok: ${folder.uid}`)
    return existing.uid
  }
  await grafanaFetch(baseUrl, token, "/api/folders", {
    method: "POST",
    body: { uid: folder.uid, title: folder.title },
  })
  console.log(`folder created: ${folder.uid}`)
  return folder.uid
}

async function upsertContactPoint(baseUrl, token, contactPoint, emails) {
  const body = {
    uid: contactPoint.uid,
    name: contactPoint.name,
    type: "email",
    settings: {
      addresses: emails.join(";"),
      singleEmail: false,
    },
    disableResolveMessage: false,
  }
  const points = await grafanaFetch(baseUrl, token, "/api/v1/provisioning/contact-points")
  const existing = points.find((point) => point.uid === contactPoint.uid || point.name === contactPoint.name)
  if (existing?.uid) {
    await grafanaFetch(baseUrl, token, `/api/v1/provisioning/contact-points/${existing.uid}`, {
      method: "PUT",
      body: { ...body, uid: existing.uid },
    })
    console.log(`contact point updated: ${contactPoint.name} (${emails.length} recipients)`)
    return
  }
  await grafanaFetch(baseUrl, token, "/api/v1/provisioning/contact-points", {
    method: "POST",
    body,
  })
  console.log(`contact point created: ${contactPoint.name} (${emails.length} recipients)`)
}

async function putNotificationPolicy(baseUrl, token, policy) {
  await grafanaFetch(baseUrl, token, "/api/v1/provisioning/policies", {
    method: "PUT",
    body: {
      receiver: policy.receiver,
      group_by: policy.group_by,
      group_wait: policy.group_wait,
      group_interval: policy.group_interval,
      repeat_interval: policy.repeat_interval,
      routes: [],
    },
  })
  console.log(`notification policy root receiver -> ${policy.receiver}`)
}

async function upsertAlertRules(baseUrl, token, rules, folderUid, datasourceUids) {
  const existing = await grafanaFetch(baseUrl, token, "/api/v1/provisioning/alert-rules")
  const byUid = new Map(existing.map((rule) => [rule.uid, rule]))
  for (const rule of rules) {
    const body = buildAlertRule(rule, folderUid, datasourceUids)
    if (byUid.has(rule.uid)) {
      await grafanaFetch(baseUrl, token, `/api/v1/provisioning/alert-rules/${rule.uid}`, {
        method: "PUT",
        body,
      })
      console.log(`alert rule updated: ${rule.uid}`)
    } else {
      await grafanaFetch(baseUrl, token, "/api/v1/provisioning/alert-rules", {
        method: "POST",
        body,
      })
      console.log(`alert rule created: ${rule.uid}`)
    }
  }
}

async function smFetch(apiUrl, token, path, { method = "GET", body } = {}) {
  const response = await fetch(new URL(path, apiUrl.endsWith("/") ? apiUrl : `${apiUrl}/`), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = { raw: text }
    }
  }
  if (!response.ok) {
    fail(`SM ${method} ${path} -> ${response.status}: ${typeof json === "object" ? JSON.stringify(json) : text}`)
  }
  return json
}

async function upsertSyntheticChecks(manifest) {
  const token = process.env.GRAFANA_SM_ACCESS_TOKEN?.trim()
  if (!token) {
    console.log("skip synthetic checks: GRAFANA_SM_ACCESS_TOKEN not set")
    return
  }
  const apiUrl = process.env.GRAFANA_SM_API_URL?.trim() || "https://synthetic-monitoring-api.grafana.net"
  const wantedProbeNames = (process.env.GRAFANA_SM_PROBE_NAMES || "NewYork,London,Frankfurt")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)

  const probes = await smFetch(apiUrl, token, "/api/v1/probe/list")
  const probeIds = wantedProbeNames
    .map((name) => {
      const match = probes.find((probe) => probe.name === name && !probe.deprecated)
      if (!match) fail(`SM probe not found: ${name}`)
      return match.id
    })
    .filter(Boolean)

  const existing = await smFetch(apiUrl, token, "/api/v1/check/list")
  for (const check of manifest.syntheticChecks) {
    const payload = {
      job: check.job,
      target: check.target,
      frequency: check.frequencyMs,
      timeout: check.timeoutMs,
      enabled: true,
      probes: probeIds,
      labels: Object.entries(check.labels ?? {}).map(([name, value]) => ({ name, value: String(value) })),
      settings: {
        http: {
          method: "GET",
          ipVersion: "V4",
          failIfNotSSL: true,
          validStatusCodes: [200],
        },
      },
    }
    const prior = existing.find((item) => item.job === check.job)
    if (prior?.id) {
      await smFetch(apiUrl, token, "/api/v1/check/update", {
        method: "POST",
        body: { ...payload, id: prior.id, tenantId: prior.tenantId },
      })
      console.log(`synthetic check updated: ${check.job} -> ${check.target}`)
    } else {
      await smFetch(apiUrl, token, "/api/v1/check/add", {
        method: "POST",
        body: payload,
      })
      console.log(`synthetic check created: ${check.job} -> ${check.target}`)
    }
  }
}

function printDryRun(manifest) {
  console.log("manifest ok")
  console.log(`  folder: ${manifest.folder.uid}`)
  console.log(`  contact point: ${manifest.contactPoint.name}`)
  console.log(`  synthetic checks (${manifest.syntheticChecks.length}):`)
  for (const check of manifest.syntheticChecks) {
    console.log(`    - ${check.job} every ${check.frequencyMs / 1000}s -> ${check.target}`)
  }
  console.log(`  alert rules (${manifest.alertRules.length}):`)
  for (const rule of manifest.alertRules) {
    console.log(`    - ${rule.uid} [${rule.datasource}] for=${rule.for} :: ${rule.title}`)
  }
  console.log("run with --apply after setting GRAFANA_CLOUD_URL, GRAFANA_CLOUD_SERVICE_TOKEN, ADMIN_EMAILS (+ GRAFANA_SM_ACCESS_TOKEN for uptime checks)")
}

async function main() {
  const manifest = loadManifest()
  if (!APPLY) {
    printDryRun(manifest)
    return
  }

  const baseUrl = requireEnv("GRAFANA_CLOUD_URL")
  const token = requireEnv("GRAFANA_CLOUD_SERVICE_TOKEN")
  const emails = parseEmails(requireEnv("ADMIN_EMAILS"))
  if (emails.length === 0) fail("ADMIN_EMAILS must list at least one address")

  const folderUid = await ensureFolder(baseUrl, token, manifest.folder)
  const datasourceUids = {
    prometheus: await resolveDatasourceUid(baseUrl, token, "prometheus", "GRAFANA_PROM_DATASOURCE_UID"),
    loki: await resolveDatasourceUid(baseUrl, token, "loki", "GRAFANA_LOKI_DATASOURCE_UID"),
  }
  console.log(`datasources: prometheus=${datasourceUids.prometheus} loki=${datasourceUids.loki}`)

  await upsertContactPoint(baseUrl, token, manifest.contactPoint, emails)
  await putNotificationPolicy(baseUrl, token, manifest.notificationPolicy)
  await upsertAlertRules(baseUrl, token, manifest.alertRules, folderUid, datasourceUids)
  await upsertSyntheticChecks(manifest)
  console.log("apply complete")
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error))
})
