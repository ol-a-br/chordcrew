// ─── Song metadata: the ChordPro text is the single source of truth ─────────
//
// Title, artist, key, tempo, capo and time signature live in the ChordPro text
// as directives ({title}, {artist}, {key}, {tempo}, {capo}, {time}). The
// matching Song fields (song.title, song.artist, transcription.key/tempo/capo/
// timeSignature) are a derived cache for the library list, search and sorting:
// every write recomputes them from the text with normalizeSong() or
// songFieldsFromText().
//
// Legacy data (chords.wiki imports, older app versions, other devices) can
// still carry a value only in the fields, or a field that disagrees with the
// text:
//   - field only          → moved into the text automatically (lossless)
//   - field ≠ text        → a conflict: the fields keep their value until the
//                           user picks one (MetaConflictDialog / Curation page)

import type { Song } from '@/types'
import { buildSearchText, extractMeta, looksLikeFilename, setDirective } from '@/utils/chordpro'

export type MetaField = 'title' | 'artist' | 'key' | 'tempo' | 'capo' | 'time'

export const META_FIELDS: MetaField[] = ['title', 'artist', 'key', 'tempo', 'capo', 'time']

export interface MetaConflict {
  field: MetaField
  text: string     // value in the ChordPro text
  stored: string   // value in the song's data fields
}

export interface MetaAnalysis {
  missing: { field: MetaField; value: string }[]   // in the fields only → belongs in the text
  conflicts: MetaConflict[]
}

/** Field values as strings; '' = not set. Placeholders the importers invented count as not set. */
function storedValues(song: Song): Record<MetaField, string> {
  const t = song.transcription
  const title = (song.title ?? '').trim()
  const artist = (song.artist ?? '').trim()
  const tempo = Number(t.tempo) || 0
  const time = (t.timeSignature ?? '').trim()
  return {
    // A filename ("artist-song-chordpro1.txt") is an import artefact, not a title
    title: looksLikeFilename(title) ? '' : title,
    artist: /^unknown$/i.test(artist) ? '' : artist,
    key: (t.key ?? '').trim(),
    // The chords.wiki importer stored 120 BPM / 4/4 for songs without a value —
    // indistinguishable from real data, so a field-only 120 or 4/4 is not adopted.
    tempo: tempo > 0 ? String(tempo) : '',
    capo: (Number(t.capo) || 0) > 0 ? String(Number(t.capo)) : '',
    time,
  }
}

function textValues(content: string): Record<MetaField, string> {
  const m = extractMeta(content)
  return {
    title: (m.title ?? '').trim(),
    artist: (m.artist ?? '').trim(),
    key: (m.key ?? '').trim(),
    tempo: m.tempo != null && !Number.isNaN(m.tempo) && m.tempo > 0 ? String(m.tempo) : '',
    capo: m.capo != null && !Number.isNaN(m.capo) && m.capo > 0 ? String(m.capo) : '',
    time: (m.time ?? '').trim(),
  }
}

const IMPORT_DEFAULTS: Partial<Record<MetaField, string>> = { tempo: '120', time: '4/4' }

export interface MetaOptions {
  /** The fields come straight from a source that invents no defaults (a fresh import): adopt 120 BPM / 4/4 too. */
  trustStored?: boolean
}

/** Compare a song's data fields with its ChordPro text. */
export function analyzeSongMeta(song: Song, opts: MetaOptions = {}): MetaAnalysis {
  const stored = storedValues(song)
  const text = textValues(song.transcription.content ?? '')
  const result: MetaAnalysis = { missing: [], conflicts: [] }
  for (const field of META_FIELDS) {
    const s = stored[field], x = text[field]
    if (!s || s === x) continue
    // A stored 120 BPM / 4/4 may be an importer placeholder: never adopt it, never let it override the text
    if (!opts.trustStored && IMPORT_DEFAULTS[field] === s) continue
    if (!x) {
      result.missing.push({ field, value: s })
    } else {
      result.conflicts.push({ field, text: x, stored: s })
    }
  }
  return result
}

// ── Inserting directives ─────────────────────────────────────────────────────

const HEADER_DIRECTIVE = /^\s*\{(?!(?:start_of|end_of|so[cvbt]|eo[cvbt]|c|ci|comment|comment_italic|comment_box|cb|new_page|np|column_break|colb)\b)[^}]*\}\s*$/i

/**
 * Add directives to the song's header — after the leading block of metadata
 * directives ({title} always first), in the order given.
 */
export function insertHeaderDirectives(content: string, entries: { field: MetaField; value: string }[]): string {
  if (entries.length === 0) return content
  const lines = content.split('\n')
  let end = 0
  while (end < lines.length && HEADER_DIRECTIVE.test(lines[end])) end++
  const title = entries.find(e => e.field === 'title')
  const rest = entries.filter(e => e.field !== 'title').map(e => `{${e.field}: ${e.value}}`)
  lines.splice(end, 0, ...rest)
  if (title) lines.unshift(`{title: ${title.value}}`)
  return lines.join('\n')
}

// ── Deriving the fields from the text ────────────────────────────────────────

/** The Song fields as they follow from the ChordPro text. `fallbackTitle` only when the text has no {title}. */
export function songFieldsFromText(song: Song, content: string): Pick<Song, 'title' | 'artist' | 'searchText' | 'transcription'> {
  const x = textValues(content)
  const title = x.title || song.title
  return {
    title,
    artist: x.artist,
    searchText: buildSearchText(title, x.artist, song.tags ?? [], content),
    transcription: {
      ...song.transcription,
      content,
      key: x.key,
      tempo: Number(x.tempo) || 0,
      capo: Number(x.capo) || 0,
      timeSignature: x.time,
    },
  }
}

/**
 * Bring a song into the single-source shape: move field-only values into the
 * text and derive the fields from it. Conflicting fields keep their stored
 * value until the user resolves them. Does not touch updatedAt — the result
 * is the same on every device, so no sync is needed.
 */
export function normalizeSong<S extends Song>(song: S, opts: MetaOptions = {}): S {
  if (!song?.transcription) return song
  const { missing, conflicts } = analyzeSongMeta(song, opts)
  const content = insertHeaderDirectives(song.transcription.content ?? '', missing)
  const derived = songFieldsFromText(song, content)
  const keep = new Set(conflicts.map(c => c.field))
  const t = song.transcription
  const next = {
    ...song,
    title: keep.has('title') ? song.title : derived.title,
    artist: keep.has('artist') ? song.artist : derived.artist,
    searchText: derived.searchText,
    transcription: {
      ...derived.transcription,
      key: keep.has('key') ? t.key : derived.transcription.key,
      tempo: keep.has('tempo') ? t.tempo : derived.transcription.tempo,
      capo: keep.has('capo') ? t.capo : derived.transcription.capo,
      timeSignature: keep.has('time') ? t.timeSignature : derived.transcription.timeSignature,
    },
  }
  return songsEqual(song, next) ? song : next
}

function songsEqual(a: Song, b: Song): boolean {
  const ta = a.transcription, tb = b.transcription
  return a.title === b.title && a.artist === b.artist && a.searchText === b.searchText &&
    ta.content === tb.content && ta.key === tb.key && ta.tempo === tb.tempo &&
    ta.capo === tb.capo && ta.timeSignature === tb.timeSignature
}

/**
 * Resolve conflicts: for each field, keep the text value or write the stored
 * value into the text. Afterwards the fields are derived from the text, so the
 * song has no conflicts left. The caller bumps updatedAt and marks it pending.
 */
export function resolveSongMeta(song: Song, choices: Partial<Record<MetaField, 'text' | 'stored'>>): Song {
  let content = song.transcription.content ?? ''
  for (const c of analyzeSongMeta(song).conflicts) {
    if (choices[c.field] === 'stored') content = setDirective(content, c.field, c.stored)
  }
  return normalizeSong({ ...song, ...songFieldsFromText(song, content) })
}
