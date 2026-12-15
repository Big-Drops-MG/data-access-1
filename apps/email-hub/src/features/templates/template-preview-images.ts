const ASSET_FILE_PATH = "/api/templates/assets/file/"

const IMG_SRC = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([\s\S]*?)\2/gi

function decodeHtmlAttr(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
}

/** Same-origin template asset URL, or null when the preview should leave src alone. */
export function previewAssetUrl(
  src: string,
  pageOrigin: string
): string | null {
  const decoded = decodeHtmlAttr(src.trim())
  if (
    decoded === "" ||
    decoded.startsWith("data:") ||
    decoded.startsWith("blob:")
  ) {
    return null
  }
  let url: URL
  let origin: URL
  try {
    origin = new URL(pageOrigin)
    url = new URL(decoded, origin)
  } catch {
    return null
  }
  if (url.origin !== origin.origin) {
    return null
  }
  if (!url.pathname.startsWith(ASSET_FILE_PATH)) {
    return null
  }
  return url.href
}

export async function inlineTemplateAssetImages(
  html: string,
  pageOrigin: string,
  load: (url: string) => Promise<string | null>
): Promise<string> {
  const pattern = new RegExp(IMG_SRC.source, IMG_SRC.flags)
  const pieces: string[] = []
  let last = 0
  for (const match of html.matchAll(pattern)) {
    const index = match.index ?? 0
    pieces.push(html.slice(last, index))
    const absolute = previewAssetUrl(match[3] ?? "", pageOrigin)
    const dataUrl = absolute ? await load(absolute) : null
    if (dataUrl?.startsWith("data:image/")) {
      pieces.push(`${match[1]}${match[2]}${dataUrl}${match[2]}`)
    } else {
      pieces.push(match[0])
    }
    last = index + match[0].length
  }
  pieces.push(html.slice(last))
  return pieces.join("")
}
