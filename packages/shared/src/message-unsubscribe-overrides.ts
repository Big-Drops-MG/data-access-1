import type { OfferUnsubscribeMode } from "@workspace/db"

import type { MergeData } from "./trigger-email.js"

/** Internal merge_data keys for messages without a send row (e.g. Test Send Now). */
export const MESSAGE_UNSUBSCRIBE_MODE_KEY = "__eh_unsubscribe_mode"
export const MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY = "__eh_custom_unsubscribe_url"

export type MessageUnsubscribeOverrides = {
  unsubscribeMode?: OfferUnsubscribeMode
  customUnsubscribeUrl?: string | null
}

export function encodeMessageUnsubscribeOverrides(
  mergeData: MergeData,
  overrides: MessageUnsubscribeOverrides | null | undefined
): MergeData {
  const data: MergeData = { ...mergeData }
  delete data[MESSAGE_UNSUBSCRIBE_MODE_KEY]
  delete data[MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY]

  const mode = overrides?.unsubscribeMode
  if (mode === "optizmo" || mode === "custom") {
    data[MESSAGE_UNSUBSCRIBE_MODE_KEY] = mode
  }

  const customUrl = overrides?.customUnsubscribeUrl?.trim() ?? ""
  if (customUrl !== "") {
    data[MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY] = customUrl
  }

  return data
}

export function extractMessageUnsubscribeOverrides(mergeData: MergeData): {
  mergeData: MergeData
  overrides: MessageUnsubscribeOverrides
} {
  const data: MergeData = { ...mergeData }
  const modeRaw = data[MESSAGE_UNSUBSCRIBE_MODE_KEY]
  const urlRaw = data[MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY]
  delete data[MESSAGE_UNSUBSCRIBE_MODE_KEY]
  delete data[MESSAGE_CUSTOM_UNSUBSCRIBE_URL_KEY]

  const overrides: MessageUnsubscribeOverrides = {}
  if (modeRaw === "optizmo" || modeRaw === "custom") {
    overrides.unsubscribeMode = modeRaw
  }
  if (typeof urlRaw === "string") {
    const trimmed = urlRaw.trim()
    if (trimmed !== "") {
      overrides.customUnsubscribeUrl = trimmed
    }
  }

  return { mergeData: data, overrides }
}
