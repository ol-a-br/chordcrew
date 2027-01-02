/**
 * On-device diagnostics log for ChurchTools, Cloud Sync and App Check.
 *
 * Problems on an iPad can't be investigated from the browser console, so the
 * last entries are kept in localStorage and shown in Settings → Diagnostics,
 * where they can be copied into a bug report. Entries are technical (English,
 * not localized) and must never contain secrets: no tokens, no song content.
 * Every entry is mirrored to the console.
 */

export type DiagArea = 'churchtools' | 'sync' | 'appcheck'
export type DiagLevel = 'info' | 'warn' | 'error'

export interface DiagEntry {
  at: number
  area: DiagArea
  level: DiagLevel
  message: string
  detail?: string
}

const STORAGE_KEY = 'chordcrew-diag-log'
const MAX_ENTRIES = 100
const listeners = new Set<() => void>()

export function readDiag(): DiagEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Record an entry. Never throws — diagnostics must not break the code path they observe. */
export function logDiag(area: DiagArea, level: DiagLevel, message: string, detail?: unknown): void {
  const detailText = detail === undefined ? undefined : describeDetail(detail)
  const consoleFn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info
  consoleFn(`[${area}] ${message}`, ...(detail === undefined ? [] : [detail]))
  try {
    const entries = readDiag()
    entries.push({ at: Date.now(), area, level, message, ...(detailText ? { detail: detailText } : {}) })
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)))
    listeners.forEach(fn => fn())
  } catch { /* storage full or unavailable */ }
}

export function clearDiag(): void {
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
  listeners.forEach(fn => fn())
}

export function subscribeDiag(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** Plain-text form for copying into a bug report. */
export function formatDiag(entries: DiagEntry[]): string {
  return entries.map(e =>
    `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} [${e.area}] ${e.message}${e.detail ? ` — ${e.detail}` : ''}`
  ).join('\n')
}

function describeDetail(detail: unknown): string {
  if (detail instanceof Error) {
    const code = (detail as { code?: unknown }).code
    return `${detail.name}${code ? ` (${String(code)})` : ''}: ${detail.message}`
  }
  if (typeof detail === 'string') return detail
  try { return JSON.stringify(detail) } catch { return String(detail) }
}
