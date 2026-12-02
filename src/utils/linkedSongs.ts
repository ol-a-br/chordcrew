import type { Song } from '@/types'

/** Collapse all whitespace runs to a single space for content comparison. */
export function normalizeContent(content: string): string {
  return content.replace(/\s+/g, ' ').trim()
}

/**
 * Returns true when two linked songs have drifted from each other.
 *
 * Compares: transcription content, title, artist, tags. Tempo and capo live in
 * the content as directives (single source, src/utils/songMeta.ts).
 * Intentionally excludes the key — the {key} directive and transcription.key
 * (different keys per book are allowed, D3).
 */
export function isSongDiverged(a: Song, b: Song): boolean {
  const withoutKey = (c: string) => normalizeContent(c.replace(/\{key\s*:[^}]*\}/gi, ''))
  if (withoutKey(a.transcription.content) !== withoutKey(b.transcription.content)) return true
  if (a.title !== b.title) return true
  if ((a.artist ?? '') !== (b.artist ?? '')) return true
  const tagsA = [...(a.tags ?? [])].sort().join('\0')
  const tagsB = [...(b.tags ?? [])].sort().join('\0')
  if (tagsA !== tagsB) return true
  return false
}

/**
 * Given a song and a map of all songs, resolve its linked copies.
 * Returns { found: Song[], broken: string[] } where broken is linked IDs
 * that no longer exist in the local DB.
 */
export function resolveLinkedSongs(
  song: Song,
  songMap: Map<string, Song>,
): { found: Song[]; broken: string[] } {
  const found: Song[] = []
  const broken: string[] = []
  for (const id of song.linkedSongIds ?? []) {
    const linked = songMap.get(id)
    if (linked) found.push(linked)
    else broken.push(id)
  }
  return { found, broken }
}

/**
 * Returns divergence status for a song relative to its linked copies.
 * - 'none'    — no linked copies
 * - 'in-sync' — all copies identical (key excluded)
 * - 'diverged' — at least one copy has drifted
 * - 'broken'  — at least one linked ID no longer resolves
 */
export type LinkStatus = 'none' | 'in-sync' | 'diverged' | 'broken'

export function getLinkStatus(song: Song, songMap: Map<string, Song>): LinkStatus {
  if (!song.linkedSongIds?.length) return 'none'
  const { found, broken } = resolveLinkedSongs(song, songMap)
  if (broken.length > 0) return 'broken'
  if (found.some(linked => isSongDiverged(song, linked))) return 'diverged'
  return 'in-sync'
}

function normalizeTitle(text: string | undefined): string {
  return (text ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Find the song among `candidates` (e.g. a team book) that is the same song as
 * `song`, so it can be reused instead of creating another copy. Strongest match wins:
 * 1. a linked copy of `song` (in either direction), even if it has drifted
 * 2. the same ChurchTools song
 * 3. the same chords and lyrics (whitespace ignored; metadata like key or tags may differ)
 * 4. the same title, and the same artist when both songs have one
 */
export function findExistingCopy(song: Song, candidates: Song[]): Song | undefined {
  const others = candidates.filter(c => c.id !== song.id)
  const linkedIds = new Set(song.linkedSongIds ?? [])
  const content = normalizeContent(song.transcription.content)
  const title = normalizeTitle(song.title)
  const artist = normalizeTitle(song.artist)
  return (
    others.find(c => linkedIds.has(c.id) || c.linkedSongIds?.includes(song.id)) ??
    (song.ctSongId ? others.find(c => c.ctSongId === song.ctSongId) : undefined) ??
    others.find(c => normalizeContent(c.transcription.content) === content) ??
    (title ? others.find(c => {
      const otherArtist = normalizeTitle(c.artist)
      return normalizeTitle(c.title) === title && (!artist || !otherArtist || otherArtist === artist)
    }) : undefined)
  )
}
