import { describe, expect, it } from "vitest"

import {
  consumeEmailDraft,
  flushEmailDraft,
  mergeRecipientEmails,
} from "./test-email-chips"

describe("consumeEmailDraft", () => {
  it("chips a .com address as soon as it is complete", () => {
    expect(consumeEmailDraft("ada@example.com")).toEqual({
      chips: ["ada@example.com"],
      draft: "",
      invalid: false,
    })
  })

  it("chips a .in address and keeps the next unfinished address", () => {
    expect(consumeEmailDraft("ada@example.in, grace@")).toEqual({
      chips: ["ada@example.in"],
      draft: "grace@",
      invalid: false,
    })
  })

  it("does not chip .co before .com or .in is finished", () => {
    expect(consumeEmailDraft("ada@example.co")).toEqual({
      chips: [],
      draft: "ada@example.co",
      invalid: false,
    })
  })

  it("chips .co.in only when .in is complete", () => {
    expect(consumeEmailDraft("ada@example.co.in")).toEqual({
      chips: ["ada@example.co.in"],
      draft: "",
      invalid: false,
    })
  })

  it("chips other domains after a separator", () => {
    expect(consumeEmailDraft("ada@example.org ")).toEqual({
      chips: ["ada@example.org"],
      draft: "",
      invalid: false,
    })
    expect(consumeEmailDraft("ada@example.org")).toEqual({
      chips: [],
      draft: "ada@example.org",
      invalid: false,
    })
  })

  it("splits a pasted list on commas, spaces, and new lines", () => {
    expect(
      consumeEmailDraft("ada@example.com\nbob@site.in, cara@example.org,")
    ).toEqual({
      chips: ["ada@example.com", "bob@site.in", "cara@example.org"],
      draft: "",
      invalid: false,
    })
  })

  it("keeps an invalid token for correction and still chips the valid prefix", () => {
    expect(
      consumeEmailDraft("ada@example.com, not-an-email, bob@site.in")
    ).toEqual({
      chips: ["ada@example.com"],
      draft: "not-an-email, bob@site.in",
      invalid: true,
    })
  })

  it("stores the whole address in lowercase, not a display name", () => {
    expect(consumeEmailDraft("Ada@Example.COM")).toEqual({
      chips: ["ada@example.com"],
      draft: "",
      invalid: false,
    })
  })
})

describe("mergeRecipientEmails", () => {
  it("skips duplicates that differ only by case", () => {
    expect(
      mergeRecipientEmails(
        ["ada@example.com"],
        ["Ada@Example.com", "bob@site.in"]
      )
    ).toEqual(["ada@example.com", "bob@site.in"])
  })
})

describe("flushEmailDraft", () => {
  it("commits a finished address that is still in the draft", () => {
    expect(flushEmailDraft(["ada@example.com"], "bob@site.org")).toEqual({
      chips: ["ada@example.com", "bob@site.org"],
      draft: "",
      invalid: false,
    })
  })

  it("rejects a draft that is not an email", () => {
    expect(flushEmailDraft([], "not-an-email")).toEqual({
      chips: [],
      draft: "not-an-email",
      invalid: true,
    })
  })
})
