import { getToken } from 'firebase/app-check'
import { auth, appCheck } from '@/firebase'
import type { CTSong, CTArrangement, CTEvent, CTCategory, CTAgenda } from './types'
import i18n from '@/i18n'
import { logDiag } from '@/utils/diagLog'
import { CtApiError } from './ctErrors'

// Keys the ChurchTools API accepts on arrangements
const CT_VALID_KEYS = new Set([
  'A', 'Ab', 'Am', 'B', 'Bb', 'Bbm', 'Bm', 'C', 'C#m', 'Cm',
  'D', 'D#m', 'Db', 'Dm', 'E', 'Eb', 'Ebm', 'Em', 'F', 'F#', 'F#m',
  'Fm', 'G', 'G#m', 'Gb', 'Gm',
])

/** ChurchTools REST response envelope; each caller casts `data` to its type. */
type CtResponse = { data: any; meta?: { pagination?: { lastPage?: number } } }

// A request that hangs (proxy cold start, ChurchTools down) must end in a
// visible error instead of a spinner that never stops.
const REQUEST_TIMEOUT_MS = 25_000
// App Check (reCAPTCHA) can stall on flaky networks; the proxy doesn't enforce
// it yet, so continue without a token rather than wait.
const APP_CHECK_TIMEOUT_MS = 5_000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>(resolve => setTimeout(() => resolve(null), ms))])
}

// The proxy only serves signed-in ChordCrew users: the Firebase ID token goes
// in its own header because Authorization carries the ChurchTools login token.
async function headers(baseUrl: string, token: string): Promise<HeadersInit> {
  const idToken = await auth?.currentUser?.getIdToken()
  if (!idToken) {
    logDiag('churchtools', 'error', 'Not signed in to ChordCrew — ChurchTools requests need a Firebase sign-in')
    throw new Error(i18n.t('ct.signInRequired'))
  }
  // Plain fetch() doesn't attach App Check like the Firebase SDKs do.
  const appCheckResult = appCheck
    ? await withTimeout(getToken(appCheck).catch((err: unknown) => {
        logDiag('churchtools', 'warn', 'App Check token unavailable', err)
        return null
      }), APP_CHECK_TIMEOUT_MS)
    : null
  if (appCheck && !appCheckResult) logDiag('churchtools', 'warn', 'Continuing without App Check token')
  return {
    'Content-Type': 'application/json',
    'Authorization': `Login ${token}`,
    'X-CT-Base-URL': baseUrl,
    'X-Firebase-ID-Token': idToken,
    ...(appCheckResult?.token ? { 'X-Firebase-AppCheck': appCheckResult.token } : {}),
  }
}

/**
 * Every ChurchTools call: browser → /ct-api proxy (Firebase Function, avoids
 * CORS; it validates the target is *.church.tools) → ChurchTools REST API.
 * Throws CtApiError with a user-facing message; logs every failure to the
 * diagnostics log (Settings → Diagnostics). Returns the parsed JSON body.
 */
async function ctRequest<T = CtResponse>(
  baseUrl: string,
  token: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const ctx = { method, path, baseUrl }
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`/ct-api${path}`, {
      method,
      headers: await headers(baseUrl, token),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    })
  } catch (err) {
    if (!(err instanceof TypeError) && !(err instanceof DOMException)) throw err  // e.g. signInRequired
    const error = controller.signal.aborted
      ? new CtApiError({ kind: 'timeout', seconds: REQUEST_TIMEOUT_MS / 1000 }, ctx)
      // Chrome: "Failed to fetch", Safari: "Load failed", Firefox: "NetworkError…"
      : new CtApiError({ kind: 'network', reason: err.message }, ctx)
    logDiag('churchtools', 'error', error.detail, `after ${Date.now() - started} ms, online=${navigator.onLine}`)
    throw error
  } finally {
    clearTimeout(timer)
  }

  const text = await res.text().catch(() => '')
  let json: Record<string, unknown> | null = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON — e.g. an HTML error page */ }

  if (!res.ok) {
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    const error = new CtApiError({
      kind: 'http',
      status: res.status,
      proxyError: str(json?.error),
      ctMessage: str(json?.translatedMessage) ?? str(json?.message),
      ctMessageKey: str(json?.messageKey),
    }, ctx)
    logDiag('churchtools', 'error', error.detail, json ? undefined : `non-JSON body: ${text.slice(0, 120)}`)
    throw error
  }
  return (json ?? {}) as T
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export async function ctWhoAmI(
  baseUrl: string,
  token: string,
): Promise<{ id: number; firstName: string; lastName: string }> {
  const data = await ctRequest(baseUrl, token, 'GET', '/whoami')
  return {
    id: data.data.id,
    firstName: data.data.firstName ?? '',
    lastName: data.data.lastName ?? '',
  }
}

// ── Songs ─────────────────────────────────────────────────────────────────────

export async function ctGetAllSongs(baseUrl: string, token: string): Promise<CTSong[]> {
  const songs: CTSong[] = []
  let page = 1
  for (;;) {
    const data = await ctRequest(baseUrl, token, 'GET', `/songs?limit=100&page=${page}`)
    songs.push(...(data.data as CTSong[]))
    if (page >= (data.meta?.pagination?.lastPage ?? 1)) break
    page++
  }
  return songs
}

export async function ctCreateSong(
  baseUrl: string,
  token: string,
  song: { name: string; author?: string | null; ccli?: string | null; copyright?: string | null; categoryId: number },
): Promise<CTSong> {
  const data = await ctRequest(baseUrl, token, 'POST', '/songs', {
    name: song.name,
    categoryId: song.categoryId,
    ...(song.author ? { author: song.author } : {}),
    ...(song.ccli ? { ccli: song.ccli } : {}),
    ...(song.copyright ? { copyright: song.copyright } : {}),
  })
  return data.data as CTSong
}

export async function ctCreateArrangement(
  baseUrl: string,
  token: string,
  songId: number,
  arr: { key?: string | null; tempo?: number | null; beat?: string | null; duration?: number | null },
): Promise<CTArrangement> {
  const body: Record<string, unknown> = { name: 'Standard-Arrangement' }
  if (arr.key && CT_VALID_KEYS.has(arr.key)) body.key = arr.key
  if (arr.tempo && arr.tempo > 0) body.tempo = arr.tempo
  if (arr.beat) body.beat = arr.beat
  if (arr.duration && arr.duration > 0) body.duration = arr.duration

  const data = await ctRequest(baseUrl, token, 'POST', `/songs/${songId}/arrangements`, body)
  return data.data as CTArrangement
}

// ── Events ────────────────────────────────────────────────────────────────────

export async function ctGetEvents(baseUrl: string, token: string, date: string): Promise<CTEvent[]> {
  const nextDay = new Date(date)
  nextDay.setDate(nextDay.getDate() + 1)
  const to = nextDay.toISOString().slice(0, 10)
  const data = await ctRequest(baseUrl, token, 'GET', `/events?from=${date}&to=${to}&limit=50`)
  return (data.data as CTEvent[]).filter(e => !e.isCanceled)
}

export async function ctGetEventAgendaSongs(
  baseUrl: string,
  token: string,
  eventId: number,
): Promise<CTSong[]> {
  const data = await ctRequest(baseUrl, token, 'GET', `/events/${eventId}/agenda/songs`)
  return data.data as CTSong[]
}

export async function ctAddAgendaItem(
  baseUrl: string,
  token: string,
  eventId: number,
  arrangementId: number,
  note?: string,
): Promise<void> {
  await ctRequest(baseUrl, token, 'POST', `/events/${eventId}/agenda/items`, {
    type: 'song',
    arrangementId,
    ...(note ? { note } : {}),
  })
}

export async function ctGetAgenda(baseUrl: string, token: string, eventId: number): Promise<CTAgenda> {
  const data = await ctRequest(baseUrl, token, 'GET', `/events/${eventId}/agenda`)
  return data.data as CTAgenda
}

// PUT full agenda — the only documented way to control item positions.
// Items in newArrangementIds are inserted after the last item of the target
// section (identified by sectionItemIndex, an index into agenda.items).
// All existing items are preserved in order; PUT recreates them so item IDs
// change, but serviceGroupNotes are empty for typical use.
export async function ctPutAgendaWithSection(
  baseUrl: string,
  token: string,
  eventId: number,
  agenda: CTAgenda,
  newArrangementIds: number[],
  sectionItemIndex: number,  // index in agenda.items of the chosen header
): Promise<void> {
  const items = agenda.items

  // Find the last item index that belongs to this section (before next header)
  let insertAfterIndex = sectionItemIndex
  for (let i = sectionItemIndex + 1; i < items.length; i++) {
    if (items[i].type === 'header') break
    insertAfterIndex = i
  }

  // Reconstruct PUT payload from existing items
  type PutItem = { type: string; title?: string; note?: string; duration?: number; responsible?: string; arrangementId?: number }
  const toPayload = (it: (typeof items)[number]): PutItem => ({
    type: it.type,
    ...(it.title ? { title: it.title } : {}),
    ...(it.note ? { note: it.note } : {}),
    ...(it.duration > 0 ? { duration: it.duration } : {}),
    ...(it.responsible?.text ? { responsible: it.responsible.text } : {}),
    ...(it.type === 'song' && it.song?.arrangementId ? { arrangementId: it.song.arrangementId } : {}),
  })

  const newItems: PutItem[] = newArrangementIds.map(id => ({ type: 'song', arrangementId: id }))

  const putItems = [
    ...items.slice(0, insertAfterIndex + 1).map(toPayload),
    ...newItems,
    ...items.slice(insertAfterIndex + 1).map(toPayload),
  ]

  await ctRequest(baseUrl, token, 'PUT', `/events/${eventId}/agenda`, {
    calendarId: agenda.calendarId,
    eventStartPosition: agenda.eventStartPosition ?? 0,
    items: putItems,
  })
}

export async function ctDeleteSong(baseUrl: string, token: string, songId: number): Promise<void> {
  await ctRequest(baseUrl, token, 'DELETE', `/songs/${songId}`)
}

export async function ctUpdateSong(
  baseUrl: string,
  token: string,
  songId: number,
  patch: { name?: string; author?: string | null; ccli?: string | null; copyright?: string | null },
): Promise<CTSong> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name
  if ('author' in patch) body.author = patch.author ?? ''
  if ('ccli' in patch) body.ccli = patch.ccli ?? ''
  if ('copyright' in patch) body.copyright = patch.copyright ?? ''
  const data = await ctRequest(baseUrl, token, 'PATCH', `/songs/${songId}`, body)
  return data.data as CTSong
}

// CT requires a full PUT (not PATCH) to change categoryId.
// Mirrors what the CT web app sends — preserves all existing fields
// and overrides only what's in `overrides`.
export async function ctPutSong(
  baseUrl: string,
  token: string,
  song: CTSong,
  overrides: { categoryId?: number; ccli?: string | null; author?: string | null; copyright?: string | null },
): Promise<CTSong> {
  const body = {
    id: String(song.id),
    name: song.name,
    author: 'author' in overrides ? (overrides.author ?? '') : (song.author ?? ''),
    copyright: 'copyright' in overrides ? (overrides.copyright ?? '') : (song.copyright ?? ''),
    ccli: 'ccli' in overrides ? (overrides.ccli ?? '') : (song.ccli ?? ''),
    categoryId: overrides.categoryId ?? song.category.id,
    practice_yn: 0,
    shouldPractice: false,
    arrangements: song.arrangements.map(a => ({
      name: a.name,
      isDefault: a.isDefault,
      tempo: a.tempo,
    })),
  }
  const data = await ctRequest(baseUrl, token, 'PUT', `/songs/${song.id}`, body)
  return data.data as CTSong
}

export async function ctUpdateArrangement(
  baseUrl: string,
  token: string,
  songId: number,
  arrangementId: number,
  patch: { key?: string | null; tempo?: number | null; beat?: string | null; duration?: number | null },
): Promise<CTArrangement> {
  const body: Record<string, unknown> = {}
  if (patch.key !== undefined) body.key = patch.key && CT_VALID_KEYS.has(patch.key) ? patch.key : null
  if (patch.tempo !== undefined) body.tempo = patch.tempo && patch.tempo > 0 ? patch.tempo : null
  if (patch.beat !== undefined) body.beat = patch.beat ?? null
  if (patch.duration !== undefined) body.duration = patch.duration && patch.duration > 0 ? patch.duration : null
  const data = await ctRequest(baseUrl, token, 'PATCH', `/songs/${songId}/arrangements/${arrangementId}`, body)
  return data.data as CTArrangement
}

// ── Masterdata ────────────────────────────────────────────────────────────────

export async function ctGetSongCategories(baseUrl: string, token: string): Promise<CTCategory[]> {
  const data = await ctRequest(baseUrl, token, 'GET', '/event/masterdata')
  return (data.data?.songCategories ?? []) as CTCategory[]
}
