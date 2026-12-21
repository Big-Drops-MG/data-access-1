export const FBL_IFRAME_SANDBOX =
  "allow-popups allow-popups-to-escape-sandbox" as const

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isFblMessageUuid(value: string): boolean {
  return UUID_RE.test(value.trim())
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function buildFblSrcDoc(message: {
  html: string | null
  text: string | null
}): string {
  const body =
    message.html !== null && message.html.length > 0
      ? message.html
      : `<pre style="white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin:0;padding:16px;">${escapeHtml(message.text ?? "")}</pre>`
  return `<base target="_blank" rel="noopener noreferrer">${body}`
}
