/**
 * Turn the {url} directive of a song into a link target. Song text is
 * untrusted (team songs, imports), so only web links are allowed — never
 * javascript:, data: or app-specific schemes. "example.com/song" without a
 * scheme is treated as https. Returns undefined when there is nothing safe to open.
 */
export function safeExternalUrl(raw: string | undefined): string | undefined {
  const value = raw?.trim()
  if (!value) return undefined
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch {
    return undefined
  }
}
