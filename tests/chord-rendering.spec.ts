/**
 * Chord rendering regression tests.
 *
 * Bug reports (against a real imported ChordPro file with {key: G} {capo: 2}):
 *  1. "Cmaj7" rendered grey/italic and truncated to "Cma7". Root cause:
 *     chordsheetjs's Html/Text formatters auto-transpose every chord by
 *     -capo semitones and re-normalize chord suffixes at render time whenever
 *     a {capo} directive is present — regardless of any transpose requested.
 *     "maj7" got rewritten to chordsheetjs's internal "ma7" spelling, which
 *     isn't in ChordCrew's isKnownChord() quality list, so it fell back to
 *     the "unknown chord" grey/italic annotation style.
 *  2. Transposing into an extreme key (e.g. G -> Gb) correctly respells a
 *     chord as "Cbmaj7", but "Cb" wasn't in isKnownChord()'s ROOTS list, so
 *     the same grey/italic fallback kicked in again for a different reason.
 *  3. Chord-only instrumental lines ("[Em] [D] [Cmaj7]") rendered with zero
 *     pixels between adjacent chords ("EmDCmaj7") because chordsheetjs drops
 *     the spaces between chord-only brackets, and a <ruby> element with an
 *     empty base has no width to separate it from its neighbour.
 *
 * These can only be verified in a real browser: the bug lives in DOM/CSS
 * layout (ruby element sizing) and in the exact class chordsheetjs's
 * formatters assign, not in the string output alone.
 */

import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { randomUUID } from 'crypto'

const CAPO_SONG = `{title: Capo Chord Test}
{key: G}
{capo: 2}

{comment: Interlude (2x)}
[Em] [D] [Cmaj7]

{start_of_verse: Verse}
[Em]Line one [D]with a [Cmaj7]chord [G]here
{end_of_verse}
`

interface Seeds {
  songId: string
}

async function seedSong(page: Page, content: string, title: string): Promise<Seeds> {
  const ids = { bookId: randomUUID(), songId: randomUUID(), now: Date.now() }
  await page.evaluate((d) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('ChordCrewDB')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['books', 'songs'], 'readwrite')
      tx.onerror = () => reject(tx.error)
      tx.oncomplete = () => resolve()
      tx.objectStore('books').put({
        id: d.bookId, title: 'Test', author: '', ownerId: 'local',
        readOnly: false, shareable: false, createdAt: d.now, updatedAt: d.now,
      })
      tx.objectStore('songs').put({
        id: d.songId, bookId: d.bookId, title: d.title, artist: '', tags: [],
        searchText: d.title, isFavorite: false, savedAt: d.now, updatedAt: d.now,
        transcription: {
          content: d.content, key: 'G', capo: 2, tempo: 0, timeSignature: '4/4',
          duration: 0, chordNotation: 'standard', instrument: 'guitar',
          tuning: 'standard', format: 'chordpro',
        },
      })
    }
  }), { ...ids, content, title })
  return { songId: ids.songId }
}

async function waitForApp(page: Page) {
  await page.goto('/')
  const langBtn = page.locator('button').filter({ hasText: 'English' }).first()
  const onboarding = await langBtn.waitFor({ state: 'visible', timeout: 10_000 })
    .then(() => true).catch(() => false)
  if (onboarding) {
    await langBtn.click()
    await page.locator('button').filter({ hasText: /local mode/i }).first()
      .waitFor({ state: 'visible', timeout: 5000 })
    await page.locator('button').filter({ hasText: /local mode/i }).first().click()
    await page.locator('button').filter({ hasText: /^Skip$/i }).first()
      .waitFor({ state: 'visible', timeout: 5000 })
    await page.locator('button').filter({ hasText: /^Skip$/i }).first().click()
    await page.waitForURL(/\/library/, { timeout: 8000 })
  }
  await page.locator('aside').first().waitFor({ state: 'attached', timeout: 8000 })
}

async function openViewer(page: Page, songId: string) {
  await page.goto(`/view/${songId}`)
  await page.locator('.chordpro-output').waitFor({ state: 'visible', timeout: 15_000 })
  await page.waitForTimeout(300)
}

// Given a chord's visible text, find its rendered <rt> chord annotation and
// report whether it carries the "unknown chord" grey/italic fallback class.
async function chordInfo(page: Page, chordText: string) {
  return page.evaluate((text) => {
    const rt = Array.from(document.querySelectorAll('rt.chord'))
      .find(el => el.textContent === text)
    if (!rt) return null
    return {
      isAnnotation: rt.classList.contains('chord-annotation'),
      text: rt.textContent,
    }
  }, chordText)
}

test.describe('Chord rendering — capo directive must not alter chords', () => {
  let songId: string

  test.beforeEach(async ({ page }) => {
    await waitForApp(page)
    ;({ songId } = await seedSong(page, CAPO_SONG, 'Capo Chord Test'))
  })

  test('Cmaj7 renders verbatim as a real chord, not the grey "unknown chord" fallback', async ({ page }) => {
    await openViewer(page, songId)
    const info = await chordInfo(page, 'Cmaj7')
    expect(info, '"Cmaj7" must appear verbatim somewhere in the rendered chord sheet').not.toBeNull()
    expect(info!.isAnnotation, 'Cmaj7 must not fall back to chord-annotation styling').toBe(false)
  })

  test('capo does not silently shift chord roots down in pitch', async ({ page }) => {
    await openViewer(page, songId)
    const html = await page.locator('.chordpro-output').innerHTML()
    // The auto-capo-shift bug would turn Em -> Dm, D -> C, G -> F.
    expect(html).not.toMatch(/>Dm</)
    expect(html).not.toMatch(/>F</)
  })

  test('transposing into an extreme key (G -> Gb) renders a practical, real chord', async ({ page }) => {
    await openViewer(page, songId)
    // G major -> Gb major is one semitone down. The IV chord "Cmaj7" lands on
    // B: chord charts write "Bmaj7", never the theoretical "Cbmaj7".
    await page.getByRole('button', { name: 'Transpose down' }).click()
    await page.waitForTimeout(200)

    const info = await chordInfo(page, 'Bmaj7')
    expect(info, '"Bmaj7" must appear after transposing G -> Gb').not.toBeNull()
    expect(info!.isAnnotation, 'Bmaj7 must not fall back to chord-annotation styling').toBe(false)
    expect(await page.locator('.chordpro-output').innerHTML()).not.toContain('Cb')
  })
})

test.describe('Chord rendering — chord-only rows must have visible spacing', () => {
  test('adjacent chords in an instrumental line do not touch (0px gap)', async ({ page }) => {
    await waitForApp(page)
    const { songId } = await seedSong(page, CAPO_SONG, 'Capo Chord Test 2')
    await openViewer(page, songId)

    const gaps = await page.evaluate(() => {
      const comments = Array.from(document.querySelectorAll('.comment'))
      const interludeComment = comments.find(c => c.textContent?.includes('Interlude'))
      if (!interludeComment) return { error: 'interlude comment not found' }
      let chordRow = interludeComment.closest('.row')?.nextElementSibling as HTMLElement | null
      while (chordRow && !chordRow.classList.contains('row')) chordRow = chordRow.nextElementSibling as HTMLElement | null
      if (!chordRow) return { error: 'chord row not found' }
      const rubies = Array.from(chordRow.querySelectorAll('ruby'))
      const rects = rubies.map(r => r.getBoundingClientRect())
      const measuredGaps: number[] = []
      for (let i = 1; i < rects.length; i++) {
        measuredGaps.push(rects[i].x - (rects[i - 1].x + rects[i - 1].width))
      }
      return { gaps: measuredGaps, count: rubies.length }
    })

    expect((gaps as { error?: string }).error, JSON.stringify(gaps)).toBeUndefined()
    const { gaps: measuredGaps, count } = gaps as { gaps: number[]; count: number }
    expect(count, 'expected 3 chord-only rubies (Em, D, Cmaj7)').toBe(3)
    for (const gap of measuredGaps) {
      expect(gap, `adjacent chord-only rubies must have a visible gap, got ${JSON.stringify(measuredGaps)}`).toBeGreaterThan(2)
    }
  })

  test('a normal lyric line does not get the chord-only-row spacing fix applied', async ({ page }) => {
    await waitForApp(page)
    const { songId } = await seedSong(page, CAPO_SONG, 'Capo Chord Test 3')
    await openViewer(page, songId)

    // Find the verse row by its lyrics. Ruby DOM order interleaves rt/chord
    // text with the lyrics, so read each row's text with the rt elements
    // removed (a ruby's base holds only the first word(s) of a lyric run; the
    // rest follows the ruby as plain text).
    const result = await page.evaluate(() => {
      const lyricsOf = (r: Element) => {
        const clone = r.cloneNode(true) as HTMLElement
        clone.querySelectorAll('rt').forEach(rt => rt.remove())
        return clone.textContent ?? ''
      }
      const row = Array.from(document.querySelectorAll('.row')).find(r => lyricsOf(r).includes('Line one'))
      if (!row) return { found: false }
      const rubies = Array.from(row.querySelectorAll('ruby'))
      // The margin before spaceChords() added any chord-collision spacing
      // (that pass saves the original value in data-chord-gap).
      const marginRights = rubies.map(r => (r as HTMLElement).dataset.chordGap ?? (r as HTMLElement).style.marginRight)
      return { found: true, joinedLyrics: lyricsOf(row), marginRights }
    })

    expect(result.found, 'verse row with "Line one" not found').toBe(true)
    expect(result.joinedLyrics).toBe('Line one with a chord here')
    // The chord-only-row fix (margin-right between chords) must never apply
    // to a row that has real lyrics.
    expect(result.marginRights?.every(m => m === '')).toBe(true)
  })
})

// ─── Adjacent chords never touch or overlap ──────────────────────────────────
// iPad (WebKit) keeps a ruby as wide as its lyric and lets a wider chord run
// over the next chord ("[(Cmaj7/G)]Na - [Am/G]me" drew Cmaj7/G on top of Am/G);
// Chromium widens the ruby but leaves the chords touching ("Cmaj7/GAm/GF").
// SongRenderer's spaceChords() measures the chords and spreads the lyric.
// Run in both engines: --project=chromium and --project=ipad.

const COLLISION_SONG = `{title: Du gewannst für uns die Siegeskron}
{key: C}

[Vers 1]
Du ge - [C]wannst für [F]uns die [(C/E)]Sie - [(Dm7)]ges - [C/E]kron  [(G7/D)] [C/E]
Trium - [Dm7]phiertest [G]über Sünd' und [C2]Tod [C] [Esus/B]  [E7/B]
[Am]Dein [(Cmaj7/G)]Na - [Am/G]me [F]hoch erhöht klingt [C2/G]durch

[Chorus]
[G]Voller [Em7]Herrlichkeit und [Am7]Pracht  [Am7/G]
[Fmaj7]Nichts ist ver - [Esus]gleichbar [E/G#]diesem [Am]Namen [Am/E]groß an [Am/G]Macht
Du [(Em7)]bist  [F]Jesus, du bist [Dm7]Herr      [G]
`

test.describe('Chord rendering — adjacent chords keep apart', () => {
  test('no two chords on a line touch or overlap in performance mode', async ({ page }) => {
    await waitForApp(page)
    const { songId } = await seedSong(page, COLLISION_SONG, 'Collision Test')
    await page.goto(`/perform/${songId}`)
    await page.locator('.chordpro-output ruby').first().waitFor({ state: 'visible', timeout: 15_000 })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)

    const result = await page.evaluate(() => {
      // Neither engine reports a chord's own width (the rt box / its last text
      // run stretch across the lyric), so measure a hidden copy of each chord.
      const out = document.querySelector<HTMLElement>('.chordpro-output')!
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap'
      out.appendChild(probe)
      const box = (rt: HTMLElement) => {
        probe.className = rt.className
        probe.innerHTML = rt.innerHTML
        const range = document.createRange()
        range.selectNodeContents(rt)
        const left = range.getClientRects()[0].left
        return { left, right: left + probe.getBoundingClientRect().width, top: rt.getBoundingClientRect().top }
      }
      const tooClose: string[] = []
      out.querySelectorAll('.row').forEach(row => {
        // Lyrics before a line's first chord sit in a ruby with an empty rt.
        const rts = Array.from(row.querySelectorAll<HTMLElement>(':scope > ruby > rt'))
          .filter(rt => rt.textContent?.trim())
        for (let i = 1; i < rts.length; i++) {
          const a = box(rts[i - 1]), b = box(rts[i])
          if (Math.abs(a.top - b.top) > 4) continue
          const gap = b.left - a.right
          if (gap < 3) tooClose.push(`${rts[i - 1].textContent}|${rts[i].textContent}: ${gap.toFixed(1)}px`)
        }
      })
      probe.remove()
      // "[G]Voller [Em7]Herrlichkeit": G is far narrower than "Voller " — a
      // line with room must not be spread out.
      const voller = Array.from(out.querySelectorAll<HTMLElement>('ruby'))
        .find(r => r.firstChild?.textContent?.startsWith('Voller'))
      return { tooClose, vollerSpaced: voller?.dataset.chordGap !== undefined }
    })

    expect(result.tooClose, 'chord pairs closer than 3px').toEqual([])
    expect(result.vollerSpaced, 'a chord with room must not get extra space').toBe(false)
  })
})

// ─── Words are never split mid-word at a line end ────────────────────────────
// Chromium (Android) applied the row's overflow-wrap:break-word inside <ruby>
// bases and broke words like "Werk|e" or "Herr|," at the line end although a
// normal break point existed earlier on the line.

const WRAP_SONG = `{title: Wrap Test}
{key: A}

{start_of_verse: Strophe 1}
[A]Großer Gott, wir [D]loben dich, [E]Herr, wir [A]preisen deine Stärke
{end_of_verse}

{start_of_chorus: Refrain}
[F#m]Vor dir neigt die [D]Erde sich und [E]bewundert deine [A]Werke
[G]I will praise you Lord [Em7]a long [D/F#]time [G]ago and ever more my friend
{end_of_chorus}
`

test.describe('Chord rendering — line wrapping', () => {
  for (const width of [420, 560, 712]) {
    test(`no word is split mid-word at a line end (${width}px)`, async ({ page }) => {
      await waitForApp(page)
      const { songId } = await seedSong(page, WRAP_SONG, 'Wrap Test')
      await page.setViewportSize({ width, height: 900 })
      await openViewer(page, songId)

      const split = await page.evaluate(() => {
        const found: string[] = []
        document.querySelectorAll('.chordpro-output ruby').forEach(ruby => {
          const base = Array.from(ruby.childNodes).find(n => n.nodeType === Node.TEXT_NODE)
          const word = base?.textContent?.trim() ?? ''
          if (!word || /\s/.test(word)) return
          const range = document.createRange()
          range.selectNodeContents(base!)
          const lines = new Set(Array.from(range.getClientRects()).map(r => Math.round(r.top)))
          if (lines.size > 1) found.push(word)
        })
        return found
      })
      expect(split, 'words split across two lines').toEqual([])
    })
  }
})

// ─── A chord inside a word sits over its own syllable ───────────────────────
// "[A]Herrlich[D]keit," rendered D right after A over the "H": a repair pass
// (e5f5f7d, widened in 4f8d26c) moved the word prefix into the next chord's
// column. Each chord must sit over the syllable that follows it in the source,
// and the two halves of a word must stay on one line (no <wbr> between them).

const MIDWORD_SONG = `{title: Mid-Word Chord Test}
{key: G}

{start_of_verse: V}
[G]Kni[Am]en und be[G]ten, [C]Gott[D]es[G]sohn ist ge[D]kom[G]men
Wo die Me[F]nschen zu Ihm flehn und [Cmaj7/G]Herr[Dsus4]lich[Em7]keit be[G]sin[D]gen
[F]Wirf dein Vertrauen auf ihn denn er trägt dich und hält dich und lässt dich nicht los und brin[F/A#]gt dich ans Ziel
Wir singen von der [A]Herrlich[D]keit, die ewig [E]blei[A]bt und immer wäh[F#m7b5/C#]rt und nie [Bm]ver[E]geht
{end_of_verse}
`

// expected: each chord → the lyric fragment that follows it in the source
const MIDWORD_EXPECTED: string[] = []
for (const line of MIDWORD_SONG.split('\n').filter(l => /^\S.*\[/.test(l) && !l.startsWith('{'))) {
  for (const m of line.matchAll(/\[([^\]]+)\]([^\[]*)/g)) MIDWORD_EXPECTED.push(`${m[1]}→${m[2].trim().split(/\s/)[0].slice(0, 3)}`)
}

test.describe('Chord rendering — chord inside a word', () => {
  for (const width of [300, 340, 380, 420, 712]) {
    test(`each chord sits over its own syllable; words never break at a chord (${width}px)`, async ({ page }) => {
      await waitForApp(page)
      const { songId } = await seedSong(page, MIDWORD_SONG, 'Mid-Word Chord Test')
      await page.setViewportSize({ width, height: 1000 })
      await openViewer(page, songId)
      const r = await page.evaluate(() => {
        const out: string[] = []
        const actual: string[] = []
        const lineOf = (n: Node, last: boolean) => { const g = document.createRange(); g.selectNodeContents(n); const rs = Array.from(g.getClientRects()); return rs.length ? Math.round(rs[last ? rs.length-1 : 0].bottom) : NaN }
        const txt = (rb: Element) => Array.from(rb.childNodes).find(c => c.nodeType === 3)
        let junctions = 0
        document.querySelectorAll('.chordpro-output .row').forEach(row => {
          row.querySelectorAll('ruby').forEach(rb => {
            const base = txt(rb); const chord = rb.querySelector('rt')!.textContent!.trim()
            // the syllable the chord sits over = base text, or the text right after an empty base
            let over = base?.textContent ?? ''
            if (!over.trim()) { const nx = rb.nextSibling; over = nx?.nodeName === 'RUBY' ? '' : (nx?.textContent ?? '') }
            if (chord) actual.push(`${chord}→${over.trim().split(/\s/)[0].slice(0, 3)}`)
            let prev = rb.previousSibling
            while (prev && prev.nodeName === 'WBR') prev = prev.previousSibling
            if (!prev || !base) return
            const prevText = prev.nodeName === 'RUBY' ? txt(prev as Element) : prev
            if (!prevText?.textContent || /\s$/.test(prevText.textContent) || /^\s/.test(base.textContent ?? '')) return
            junctions++
            if (lineOf(prevText, true) !== lineOf(base, false)) out.push(`BROKEN "${prevText.textContent.slice(-6)}|${base.textContent?.slice(0,6)}"`)
          })
        })
        return { out, junctions, actual }
      })
      r.actual.forEach((a, i) => { if (a !== MIDWORD_EXPECTED[i]) r.out.push(`misplaced: got ${a}, want ${MIDWORD_EXPECTED[i]}`) })
      expect(r.junctions, 'mid-word chord boundaries found').toBe(16)
      expect(r.out).toEqual([])
    })
  }
})
