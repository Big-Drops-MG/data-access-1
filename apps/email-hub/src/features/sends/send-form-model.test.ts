import { describe, expect, it } from "vitest"

import {
  ALL_OFFERS_VALUE,
  buildOfferOptions,
  defaultScheduledFor,
  isScheduleLeadValid,
  parseCustomHeadersJson,
  sendFormDefaults,
  sendFormSchema,
  toSendPayload,
} from "@/features/sends/send-form-model"

const id = "019a0000-0000-7000-8000-000000000010"

describe("send form model", () => {
  it("requires a name and valid ids", () => {
    const result = sendFormSchema.safeParse({
      name: "  ",
      template_version_id: id,
      category_id: id,
      sender_id: id,
      offer_id: ALL_OFFERS_VALUE,
      scheduled_for: "2026-11-05T18:00:00.000Z",
      audience_scope: "lead",
      volume_mode: "percent",
      volume_value: 100,
      seed_volume_mode: "percent",
      seed_volume_value: 100,
    })
    expect(result.success).toBe(false)
  })

  it("maps all offers to null in the payload", () => {
    const payload = toSendPayload({
      name: " Spring push ",
      template_version_id: id,
      category_id: id,
      sender_id: id,
      offer_id: ALL_OFFERS_VALUE,
      scheduled_for: "2026-11-05T18:00:00.000Z",
      audience_scope: "both",
      volume_mode: "absolute",
      volume_value: 250,
      seed_volume_mode: "percent",
      seed_volume_value: 40,
      unsubscribe_mode: "optizmo",
      custom_unsubscribe_url: "",
      custom_headers: [{ name: " X-Campaign ", value: " spring " }],
    })
    expect(payload.name).toBe("Spring push")
    expect(payload.offer_id).toBeNull()
    expect(payload.audience_scope).toBe("both")
    expect(payload.volume_mode).toBe("absolute")
    expect(payload.volume_value).toBe(250)
    expect(payload.seed_volume_mode).toBe("percent")
    expect(payload.seed_volume_value).toBe(40)
    expect(payload.unsubscribe_mode).toBe("optizmo")
    expect(payload.custom_headers).toEqual([
      { name: "X-Campaign", value: "spring" },
    ])
  })

  it("clears seed volume in the payload when scope is not both", () => {
    const payload = toSendPayload({
      name: "Spring push",
      template_version_id: id,
      category_id: id,
      sender_id: id,
      offer_id: ALL_OFFERS_VALUE,
      scheduled_for: "2026-11-05T18:00:00.000Z",
      audience_scope: "lead",
      volume_mode: "percent",
      volume_value: 100,
      seed_volume_mode: "percent",
      seed_volume_value: 40,
      unsubscribe_mode: "custom",
      custom_unsubscribe_url: "",
      custom_headers: [],
    })
    expect(payload.seed_volume_mode).toBeNull()
    expect(payload.seed_volume_value).toBeNull()
  })

  it("rejects percent volume over 100", () => {
    const result = sendFormSchema.safeParse({
      name: "Spring push",
      template_version_id: id,
      category_id: id,
      sender_id: id,
      offer_id: ALL_OFFERS_VALUE,
      scheduled_for: "2026-11-05T18:00:00.000Z",
      audience_scope: "lead",
      volume_mode: "percent",
      volume_value: 120,
      seed_volume_mode: "percent",
      seed_volume_value: 100,
    })
    expect(result.success).toBe(false)
  })

  it("enforces the 5 minute schedule lead", () => {
    const now = new Date("2026-11-05T12:00:00.000Z")
    expect(isScheduleLeadValid("2026-11-05T12:04:59.000Z", now)).toBe(false)
    expect(isScheduleLeadValid("2026-11-05T12:05:00.000Z", now)).toBe(true)
  })

  it("defaults the schedule to at least an hour ahead on a 5 minute mark", () => {
    const now = new Date("2026-11-05T12:01:00.000Z")
    expect(defaultScheduledFor(now)).toBe("2026-11-05T13:05:00.000Z")
  })

  it("defaults new sends to the workspace-selected offer when provided", () => {
    const defaults = sendFormDefaults(undefined, new Date(), {
      defaultOfferId: id,
    })
    expect(defaults.offer_id).toBe(id)
  })

  it("always offers All offers first", () => {
    expect(buildOfferOptions([])[0]).toEqual({
      value: ALL_OFFERS_VALUE,
      label: "All offers",
    })
  })

  it("parses custom headers JSON from object map and array formats", () => {
    expect(
      parseCustomHeadersJson(
        JSON.stringify({ "X-Campaign": "spring-2026", "X-Cohort": 42 })
      )
    ).toEqual({
      headers: [
        { name: "X-Campaign", value: "spring-2026" },
        { name: "X-Cohort", value: "42" },
      ],
    })

    expect(
      parseCustomHeadersJson(
        JSON.stringify([
          { name: "X-Campaign", value: "spring-2026" },
          { key: "X-Team", value: "growth" },
        ])
      )
    ).toEqual({
      headers: [
        { name: "X-Campaign", value: "spring-2026" },
        { name: "X-Team", value: "growth" },
      ],
    })

    expect(parseCustomHeadersJson("not-json")).toEqual({
      error: "Invalid JSON file.",
    })
  })

  it("rejects managed X-EH-ID in custom headers", () => {
    const result = sendFormSchema.safeParse({
      name: "Spring push",
      template_version_id: id,
      category_id: id,
      sender_id: id,
      offer_id: ALL_OFFERS_VALUE,
      scheduled_for: "2026-11-05T18:00:00.000Z",
      audience_scope: "lead",
      volume_mode: "percent",
      volume_value: 100,
      seed_volume_mode: "percent",
      seed_volume_value: 100,
      custom_headers: [{ name: "x-eh-id", value: "override" }],
    })
    expect(result.success).toBe(false)
  })
})
