import { describe, expect, it } from "vitest"

import {
  encodeMessageUnsubscribeOverrides,
  extractMessageUnsubscribeOverrides,
  MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY,
  MESSAGE_UNSUBSCRIBE_MODE_KEY,
} from "./message-unsubscribe-overrides.js"

describe("message unsubscribe overrides", () => {
  it("encodes mode and custom URL into merge_data", () => {
    expect(
      encodeMessageUnsubscribeOverrides(
        { first_name: "Ada" },
        {
          unsubscribeMode: "custom",
          customUnsubscribeUrl:
            "https://autoinsurance.quotifii.com/unsubscribe",
        }
      )
    ).toEqual({
      first_name: "Ada",
      [MESSAGE_UNSUBSCRIBE_MODE_KEY]: "custom",
      [MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY]:
        "https://autoinsurance.quotifii.com/unsubscribe",
    })
  })

  it("extracts and strips internal keys from merge_data", () => {
    expect(
      extractMessageUnsubscribeOverrides({
        first_name: "Ada",
        [MESSAGE_UNSUBSCRIBE_MODE_KEY]: "custom",
        [MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY]:
          "https://autoinsurance.quotifii.com/unsubscribe",
      })
    ).toEqual({
      mergeData: { first_name: "Ada" },
      overrides: {
        unsubscribeMode: "custom",
        customUnsubscribeUrl: "https://autoinsurance.quotifii.com/unsubscribe",
      },
    })
  })

  it("ignores blank custom URLs and unknown modes", () => {
    expect(
      encodeMessageUnsubscribeOverrides(
        {},
        { unsubscribeMode: undefined, customUnsubscribeUrl: "  " }
      )
    ).toEqual({})
    expect(
      extractMessageUnsubscribeOverrides({
        [MESSAGE_UNSUBSCRIBE_MODE_KEY]: "nope",
        [MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY]: "   ",
      })
    ).toEqual({ mergeData: {}, overrides: {} })
  })
})
