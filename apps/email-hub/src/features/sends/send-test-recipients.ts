/** Staff addresses available for New send → Test mode → Test Send Now. */
export const SEND_TEST_RECIPIENT_EMAILS = [
  "ishan@bigdropsmarketing.com",
  "sami@bigdropsmarketing.com",
  "yash@bigdropsmarketing.com",
  "sakshi@bigdropsmarketing.com",
] as const

export type SendTestRecipientEmail = (typeof SEND_TEST_RECIPIENT_EMAILS)[number]

const ALLOWED = new Set<string>(SEND_TEST_RECIPIENT_EMAILS)

export function isSendTestRecipientEmail(email: string): boolean {
  return ALLOWED.has(email.trim().toLowerCase())
}
