import { describe, expect, it } from "vitest"

import {
  createTemplateBodySchema,
  createTemplateVersionBodySchema,
  publishTemplateBodySchema,
  templateListQuerySchema,
  templateTestRecipientQuerySchema,
  testSendTemplateBodySchema,
  updateTemplateBodySchema,
} from "./schemas"

describe("template schemas", () => {
  it("defaults list limit and accepts filters", () => {
    expect(templateListQuerySchema.parse({})).toEqual({ limit: 50 })
    expect(
      templateListQuerySchema.parse({
        limit: "10",
        status: "draft",
        email_type: "thank_you",
        category_id: "019a0000-0000-7000-8000-000000000010",
      })
    ).toMatchObject({
      limit: 10,
      status: "draft",
      email_type: "thank_you",
    })
  })

  it("rejects unknown create fields", () => {
    expect(
      createTemplateBodySchema.safeParse({
        name: "A",
        category_id: "019a0000-0000-7000-8000-000000000010",
        email_type: "thank_you",
        extra: true,
      }).success
    ).toBe(false)
  })

  it("accepts optional offer_id on create", () => {
    const offerId = "019a0000-0000-7000-8000-000000000099"
    expect(
      createTemplateBodySchema.parse({
        name: "A",
        category_id: "019a0000-0000-7000-8000-000000000010",
        email_type: "thank_you",
        offer_id: offerId,
      }).offer_id
    ).toBe(offerId)
  })

  it("requires at least one patch field", () => {
    expect(updateTemplateBodySchema.safeParse({}).success).toBe(false)
    expect(
      updateTemplateBodySchema.safeParse({ status: "archived" }).success
    ).toBe(true)
  })

  it("requires subject and body_source for versions", () => {
    expect(
      createTemplateVersionBodySchema.safeParse({
        subject: "Hi",
        body_source: "<p>x</p>",
      }).success
    ).toBe(true)
    expect(
      createTemplateVersionBodySchema.safeParse({ subject: "Hi" }).success
    ).toBe(false)
  })

  it("requires version_id for publish", () => {
    expect(
      publishTemplateBodySchema.safeParse({
        version_id: "019a0000-0000-7000-8000-0000000000bb",
      }).success
    ).toBe(true)
  })

  it("accepts a test-send body with an optional email and rejects environment", () => {
    const versionId = "019a0000-0000-7000-8000-0000000000bb"
    expect(
      testSendTemplateBodySchema.safeParse({ version_id: versionId }).success
    ).toBe(true)
    expect(
      testSendTemplateBodySchema.safeParse({
        version_id: versionId,
        offer_id: null,
        idempotency_key: "once",
        merge_data: { first_name: "Ada" },
      }).success
    ).toBe(true)
    expect(
      testSendTemplateBodySchema.safeParse({
        version_id: versionId,
        email: "  Other@Example.com ",
      })
    ).toMatchObject({
      success: true,
      data: { email: "other@example.com" },
    })
    expect(
      testSendTemplateBodySchema.safeParse({
        version_id: versionId,
        to: "other@example.com",
      }).success
    ).toBe(false)
    expect(
      testSendTemplateBodySchema.safeParse({
        version_id: versionId,
        environment: "test",
      }).success
    ).toBe(false)
    expect(
      testSendTemplateBodySchema.safeParse({
        version_id: versionId,
        to_self: true,
      }).success
    ).toBe(true)
    expect(
      testSendTemplateBodySchema.safeParse({
        version_id: versionId,
        to_self: true,
        email: "other@example.com",
      }).success
    ).toBe(false)
  })

  it("requires an email type when listing saved test recipients", () => {
    const offerId = "019a0000-0000-7000-8000-0000000000dd"
    expect(
      templateTestRecipientQuerySchema.parse({
        email_type: "thank_you",
        offer_id: offerId,
      })
    ).toEqual({ email_type: "thank_you", offer_id: offerId })
    expect(
      templateTestRecipientQuerySchema.safeParse({ email_type: "thank_you" })
        .success
    ).toBe(true)
    expect(templateTestRecipientQuerySchema.safeParse({}).success).toBe(false)
  })
})
