import { emailSchema } from "@workspace/shared/client"

const CHIP_TLD = /\.(?:com|in)$/i

export type EmailDraftResult = {
  chips: string[]
  draft: string
  invalid: boolean
}

export function normalizeRecipientEmail(value: string): string | null {
  const parsed = emailSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function mergeRecipientEmails(
  existing: string[],
  incoming: string[]
): string[] {
  const seen = new Set(existing.map((email) => email.toLowerCase()))
  const next = [...existing]
  for (const email of incoming) {
    const key = email.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    next.push(email)
  }
  return next
}

export function consumeEmailDraft(raw: string): EmailDraftResult {
  if (raw.length === 0) {
    return { chips: [], draft: "", invalid: false }
  }

  const closed = /[,;\s]$/.test(raw)
  const tokens = raw.split(/[,;\s]+/).filter((token) => token.length > 0)
  const chips: string[] = []

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    const isOpen = !closed && index === tokens.length - 1
    const normalized = normalizeRecipientEmail(token)
    if (normalized && (!isOpen || CHIP_TLD.test(normalized))) {
      chips.push(normalized)
      continue
    }
    if (isOpen) {
      return { chips, draft: token, invalid: false }
    }
    return {
      chips,
      draft: tokens.slice(index).join(", "),
      invalid: true,
    }
  }

  return { chips, draft: "", invalid: false }
}

export function flushEmailDraft(
  emails: string[],
  draft: string
): EmailDraftResult {
  if (!draft.trim()) {
    return { chips: emails, draft: "", invalid: false }
  }
  const consumed = consumeEmailDraft(`${draft.trim()},`)
  return {
    chips: mergeRecipientEmails(emails, consumed.chips),
    draft: consumed.draft,
    invalid: consumed.invalid || consumed.draft.length > 0,
  }
}
