import { describe, expect, it } from 'vitest'
import type { Song } from '@/types'
import { analyzeSongMeta, insertHeaderDirectives, normalizeSong, resolveSongMeta } from './songMeta'

function song(content: string, fields: Partial<Song> & { key?: string; tempo?: number; capo?: number; time?: string } = {}): Song {
  const { key = '', tempo = 0, capo = 0, time = '', ...rest } = fields
  return {
    id: 's1', bookId: 'b1', title: 'So wie im Himmel', artist: '', tags: [], searchText: '',
    isFavorite: false, savedAt: 0, updatedAt: 1,
    transcription: {
      content, key, capo, tempo, timeSignature: time, duration: 0,
      chordNotation: 'standard', instrument: '', tuning: 'standard', format: 'chordpro',
    },
    ...rest,
  }
}

describe('analyzeSongMeta', () => {
  it('reports a key stored only in the fields as missing from the text', () => {
    const s = song('{title: So wie im Himmel}\n[D]So wie im [G]Himmel', { key: 'D' })
    expect(analyzeSongMeta(s)).toEqual({ missing: [{ field: 'key', value: 'D' }], conflicts: [] })
  })

  it('reports differing values as conflicts', () => {
    const s = song('{title: House of Miracles}\n{tempo: 71.5}', { title: 'House of Miracles', tempo: 156 })
    expect(analyzeSongMeta(s).conflicts).toEqual([{ field: 'tempo', text: '71', stored: '156' }])
  })

  it('ignores whitespace, filename titles, "Unknown" artists and importer defaults', () => {
    const s = song('{title: Obsession}\n{key: G }', {
      title: 'delirious-obsession-chordpro4.txt', artist: 'Unknown', key: 'G', tempo: 120, time: '4/4',
    })
    expect(analyzeSongMeta(s)).toEqual({ missing: [], conflicts: [] })
  })

  it('never lets a placeholder 120 BPM / 4/4 conflict with the text', () => {
    const s = song('{title: So wie im Himmel}\n{tempo: 72}\n{time: 6/8}', { tempo: 120, time: '4/4' })
    expect(analyzeSongMeta(s)).toEqual({ missing: [], conflicts: [] })
    expect(normalizeSong(s).transcription.tempo).toBe(72)
  })

  it('treats capo 0 and tempo 0 as not set', () => {
    expect(analyzeSongMeta(song('{title: So wie im Himmel}', { capo: 0, tempo: 0 }))).toEqual({ missing: [], conflicts: [] })
  })
})

describe('insertHeaderDirectives', () => {
  it('appends after the metadata header, keeps {title} first', () => {
    const out = insertHeaderDirectives('{subtitle: x}\n{ccli: 1}\n\n{start_of_verse}\n[D]la', [
      { field: 'title', value: 'T' }, { field: 'key', value: 'D' }, { field: 'tempo', value: '72' },
    ])
    expect(out).toBe('{title: T}\n{subtitle: x}\n{ccli: 1}\n{key: D}\n{tempo: 72}\n\n{start_of_verse}\n[D]la')
  })

  it('does not treat a section start or comment as header', () => {
    expect(insertHeaderDirectives('{c: Intro}\n[D]la', [{ field: 'key', value: 'D' }]))
      .toBe('{key: D}\n{c: Intro}\n[D]la')
  })
})

describe('normalizeSong', () => {
  it('moves field-only values into the text and derives fields from it', () => {
    const s = song('{title: So wie im Himmel}\n[D]So wie im [G]Himmel', { key: 'D', artist: 'Outbreakband', time: '3/4', capo: 2 })
    const n = normalizeSong(s)
    expect(n.transcription.content).toBe(
      '{title: So wie im Himmel}\n{artist: Outbreakband}\n{key: D}\n{capo: 2}\n{time: 3/4}\n[D]So wie im [G]Himmel')
    expect(n.transcription.key).toBe('D')
    expect(n.artist).toBe('Outbreakband')
    expect(n.updatedAt).toBe(s.updatedAt)
  })

  it('drops importer placeholders instead of writing them into the text', () => {
    const n = normalizeSong(song('{title: So wie im Himmel}\n[D]x', { tempo: 120, time: '4/4' }))
    expect(n.transcription.content).toBe('{title: So wie im Himmel}\n[D]x')
    expect(n.transcription.tempo).toBe(0)
    expect(n.transcription.timeSignature).toBe('')
  })

  it('keeps a conflicting stored value for the user to resolve', () => {
    const n = normalizeSong(song('{title: Mittelpunkt}\n{tempo: 90}', { title: 'Mittelpunkt', tempo: 111 }))
    expect(n.transcription.tempo).toBe(111)
    expect(analyzeSongMeta(n).conflicts).toHaveLength(1)
  })

  it('replaces a filename title with the text title', () => {
    const n = normalizeSong(song('{title: Obsession}', { title: 'delirious-obsession-chordpro4.txt' }))
    expect(n.title).toBe('Obsession')
  })

  it('returns the same object when nothing changes (idempotent)', () => {
    const once = normalizeSong(song('[D]x', { key: 'D', title: 'T' }))
    expect(normalizeSong(once)).toBe(once)
  })
})

describe('resolveSongMeta', () => {
  const s = song('{title: Kolosser 1,13-22}\n{tempo: 90}', { title: 'Kolosser 1,13', tempo: 111 })

  it('writes the stored value into the text when chosen', () => {
    const r = resolveSongMeta(s, { title: 'stored', tempo: 'stored' })
    expect(r.transcription.content).toBe('{title: Kolosser 1,13}\n{tempo: 111}')
    expect(r.title).toBe('Kolosser 1,13')
    expect(r.transcription.tempo).toBe(111)
    expect(analyzeSongMeta(r).conflicts).toEqual([])
  })

  it('keeps the text and updates the fields when the text is chosen', () => {
    const r = resolveSongMeta(s, { title: 'text', tempo: 'text' })
    expect(r.transcription.content).toBe(s.transcription.content)
    expect(r.title).toBe('Kolosser 1,13-22')
    expect(r.transcription.tempo).toBe(90)
  })
})

describe('trustStored (fresh import)', () => {
  it('adopts a real 120 BPM / 4/4 from an import', () => {
    const n = normalizeSong(song('{title: So wie im Himmel}', { tempo: 120, time: '4/4' }), { trustStored: true })
    expect(n.transcription.content).toBe('{title: So wie im Himmel}\n{tempo: 120}\n{time: 4/4}')
  })
})
