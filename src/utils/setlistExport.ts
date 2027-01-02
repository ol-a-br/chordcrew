/**
 * Setlist → rich text (HTML + plain-text fallback) for pasting into chat
 * messages, e.g. a ChurchTools group chat. Songs are numbered (dividers are
 * not), dividers become bold headings, per-slot notes follow in italics.
 */

export type SetlistExportEntry =
  | { type: 'song'; title: string; artist?: string; key?: string; tempo?: number; notes?: string }
  | { type: 'divider'; name: string; notes?: string }

export interface SetlistExportInput {
  name: string
  date?: string
  entries: SetlistExportEntry[]
}

export interface SetlistExportLabels {
  /** e.g. "{{tempo}} BPM" already resolved per call */
  tempo: (bpm: number) => string
}

export interface RichText {
  html: string
  text: string
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildSetlistRichText(input: SetlistExportInput, labels: SetlistExportLabels): RichText {
  const header = [input.name.trim(), input.date?.trim()].filter(Boolean)
  // Each block is a list of [html, text] lines; blocks are separated by a blank line.
  const blocks: [string, string][][] = []
  blocks.push([[
    `<b>${escapeHtml(header[0] ?? '')}</b>${header[1] ? ` – ${escapeHtml(header[1])}` : ''}`,
    header.join(' – '),
  ]])

  let current: [string, string][] = []
  let n = 0
  const noteLine = (notes: string): [string, string] => {
    const s = notes.trim().replace(/\s*\n\s*/g, ' ')
    return [`&nbsp;&nbsp;&nbsp;<i>${escapeHtml(s)}</i>`, `   ${s}`]
  }

  for (const e of input.entries) {
    if (e.type === 'divider') {
      if (current.length) blocks.push(current)
      current = [[`<b><u>${escapeHtml(e.name)}</u></b>`, e.name]]
      if (e.notes?.trim()) current.push(noteLine(e.notes))
      continue
    }
    n++
    const details = [e.key, e.tempo ? labels.tempo(e.tempo) : ''].filter(Boolean) as string[]
    const artist = e.artist?.trim()
    const htmlParts = [`${n}. <b>${escapeHtml(e.title)}</b>`]
    const textParts = [`${n}. ${e.title}`]
    if (artist) { htmlParts.push(` – ${escapeHtml(artist)}`); textParts.push(` – ${artist}`) }
    if (details.length) {
      htmlParts.push(` (${escapeHtml(details.join(', '))})`)
      textParts.push(` (${details.join(', ')})`)
    }
    current.push([htmlParts.join(''), textParts.join('')])
    if (e.notes?.trim()) current.push(noteLine(e.notes))
  }
  if (current.length) blocks.push(current)

  const html = blocks.map(b => `<p>${b.map(l => l[0]).join('<br>')}</p>`).join('')
  const text = blocks.map(b => b.map(l => l[1]).join('\n')).join('\n\n')
  return { html, text }
}

/** Copy HTML with a plain-text fallback; falls back to plain text only where ClipboardItem is missing. */
export async function copyRichText({ html, text }: RichText): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ])
      return true
    }
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }
}
