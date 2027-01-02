import { useMemo, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { renderToHtml, isKnownChord, expandRepeatSections, transposeKey, transposeChordName, spellingKey } from '@/utils/chordpro'

// ─── Module-level render cache ────────────────────────────────────────────────
// Persists across component remounts for the session lifetime.
// Key: `${transposeOffset}|${expandRepeats}|${content}` — putting content last
// means short prefixes separate different settings of the same song quickly.
const renderCache = new Map<string, string>()

export function isSongCached(content: string, transposeOffset: number, expandRepeats: boolean): boolean {
  const key = `${transposeOffset}|${expandRepeats ? 1 : 0}|${content}`
  return renderCache.has(key)
}

export function getCachedHtml(content: string, transposeOffset: number, expandRepeats: boolean): string {
  const key = `${transposeOffset}|${expandRepeats ? 1 : 0}|${content}`
  const cached = renderCache.get(key)
  if (cached !== undefined) return cached
  const processed = expandRepeats ? expandRepeatSections(content) : content
  const html = renderToHtml(processed, transposeOffset)
  renderCache.set(key, html)
  return html
}

/**
 * Pre-render a song's HTML in the background so the cache is warm before
 * the user navigates to it. Call after the current song has rendered.
 */
export function prewarmSongCache(
  content: string,
  transposeOffset: number,
  expandRepeats: boolean
): void {
  const key = `${transposeOffset}|${expandRepeats ? 1 : 0}|${content}`
  if (renderCache.has(key)) return
  // Use setTimeout(0) rather than requestIdleCallback: on Android under wake lock
  // the browser is rarely idle, so rIC with a 2s timeout could defer the parse
  // until right before the user swipes — defeating the warm-cache strategy.
  setTimeout(() => getCachedHtml(content, transposeOffset, expandRepeats), 0)
}
import type { ChordProError } from '@/utils/chordpro'
import { clsx } from 'clsx'
import { AlertTriangle } from 'lucide-react'

interface SongRendererProps {
  content: string
  transposeOffset?: number
  columns?: number
  lyricsOnly?: boolean
  fontScale?: number
  pageFlip?: boolean
  expandRepeats?: boolean   // expand empty repeat sections with first-occurrence content
  className?: string
  errors?: ChordProError[]
  onJumpToLine?: (line: number) => void
  songKey?: string           // transposed key — injected as meta line below title/subtitle
  tempo?: number             // BPM — injected alongside songKey
}

/** Terms (lowercase) that identify a chorus section by label text */
const CHORUS_TERMS = ['chorus', 'refrän', 'refrain', 'ref', 'refr', 'refrein']

function isChorusLabel(text: string): boolean {
  const lower = text.toLowerCase().trim()
  return CHORUS_TERMS.some(t => lower === t || lower.startsWith(t + ' ') || lower.startsWith(t + '-'))
}

// Approximate glyph widths, in em of the lyric font: a chord is JetBrains Mono
// (0.6em per char) at the rt's 0.85em size; Barlow Condensed lyrics average
// ~0.4em per char. Used to estimate how much lyric text covers a chord's width.
const CHORD_CHAR_EM = 0.51
const LYRIC_CHAR_EM = 0.4

/**
 * Split a chord position's lyric run into the part that goes into the <ruby>
 * base and the rest, which follows the ruby as plain text.
 *
 * A ruby (base + chord) is an atomic inline box: WebKit/Safari never wraps
 * text inside it, so a whole phrase sung over one chord ran past the column
 * edge on iPad. The base therefore keeps only whole words until it is about as
 * wide as the chord — so the chord still sits over its words without opening
 * a gap after them — and everything after that wraps like normal text.
 */
export function splitRubyBase(lyrics: string, chord: string): [base: string, rest: string] {
  const minChars = chord ? Math.ceil(chord.length * CHORD_CHAR_EM / LYRIC_CHAR_EM) + 1 : 0
  const words = /\S+/g
  let word: RegExpExecArray | null
  while ((word = words.exec(lyrics))) {
    const end = word.index + word[0].length
    if (end >= minChars) return [lyrics.slice(0, end), lyrics.slice(end)]
  }
  return [lyrics, '']
}

// Minimum space between two chords on the same line, in em of the chord font.
const CHORD_GAP_EM = 0.5

/**
 * Keep adjacent chords on a line apart: where a chord would touch or overlap
 * the next one, add space before the next chord so the lyric spreads out.
 *
 * Browsers disagree on how wide a ruby is when its chord is wider than its
 * lyric ("[Cmaj7/G]Na - [Am/G]me"): Chromium widens the ruby to the chord, so
 * the next chord merely touches it ("Cmaj7/GAm/G"); WebKit (iPad) keeps the
 * ruby as wide as the lyric and lets the chord run over the next chord (and
 * ignores ruby-overhang:none). Measuring the rendered chords fixes both the
 * same way. Layout-dependent, so it re-runs on resize, zoom and font load;
 * each run first removes the space added by the previous one.
 */
export function spaceChords(container: HTMLElement): void {
  container.querySelectorAll<HTMLElement>('[data-chord-gap]').forEach(el => {
    el.style.marginRight = el.dataset.chordGap ?? ''
    delete el.dataset.chordGap
  })
  // Neither engine reports a chord's real width: WebKit stretches the <rt> box
  // across the lyric below it, Chromium stretches the rt's last text run the
  // same way. So each distinct chord is measured once in a hidden span with the
  // rt's classes (`.chord` styles match `ruby rt`), and placed at the left edge
  // of its rt's first text run — with ruby-align:start that edge is exact.
  const measurer = document.createElement('span')
  measurer.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap'
  container.appendChild(measurer)
  const widths = new Map<string, number>()
  const range = document.createRange()
  const chordBox = (rt: HTMLElement) => {
    const key = `${rt.className}|${rt.innerHTML}`
    let width = widths.get(key)
    if (width === undefined) {
      measurer.className = rt.className
      measurer.innerHTML = rt.innerHTML
      width = measurer.getBoundingClientRect().width
      widths.set(key, width)
    }
    range.selectNodeContents(rt)
    const box = rt.getBoundingClientRect()
    const left = range.getClientRects()[0]?.left ?? box.left
    return { left, right: left + width, top: box.top, height: box.height, width }
  }
  try {
    // Added space can re-wrap a line and bring two other chords together, so
    // repeat until nothing touches (a couple of passes in practice).
    for (let pass = 0; pass < 3; pass++) {
      const fixes: Array<[el: HTMLElement, px: number]> = []
      container.querySelectorAll<HTMLElement>('.row.lyric-row').forEach(row => {
        const rts = Array.from(row.querySelectorAll<HTMLElement>(':scope > ruby > rt'))
        let prev = rts[0] && chordBox(rts[0])
        for (let i = 1; i < rts.length; i++) {
          const cur = chordBox(rts[i])
          const a = prev
          prev = cur
          if (!a?.width || !cur.width || !a.height) continue         // hidden (lyrics-only)
          if (Math.abs(a.top - cur.top) > a.height / 2) continue    // next line
          const gap = parseFloat(getComputedStyle(rts[i - 1]).fontSize) * CHORD_GAP_EM
          const missing = a.right + gap - cur.left
          if (missing <= 0.5) continue
          // The space goes on whatever sits right before the next chord's ruby:
          // the previous ruby or the plain lyric text following it.
          let before = rts[i].parentElement?.previousElementSibling as HTMLElement | null
          while (before?.tagName === 'WBR') before = before.previousElementSibling as HTMLElement | null
          if (before) fixes.push([before, parseFloat(getComputedStyle(before).marginRight) + missing])
        }
      })
      if (fixes.length === 0) break
      fixes.forEach(([el, px]) => {
        if (el.dataset.chordGap === undefined) el.dataset.chordGap = el.style.marginRight
        el.style.marginRight = `${px}px`
      })
    }
  } finally {
    measurer.remove()
  }
}

/** Split a chord name into root + quality + bass. E.g. "Dsus4/A" → {root:"D", quality:"sus4", bass:"/A"}
 *  Parenthesized modifiers are normalised: "D(4)" → {root:"D", quality:"4", bass:""}
 */
function splitChordName(chord: string): { root: string; quality: string; bass: string } {
  const slashIdx = chord.indexOf('/')
  const bass = slashIdx !== -1 ? chord.slice(slashIdx) : ''
  const main = slashIdx !== -1 ? chord.slice(0, slashIdx) : chord
  const m = main.match(/^([A-G][b#]?)(.*)$/)
  if (!m) return { root: chord, quality: '', bass: '' }
  let quality = m[2]
  // Normalize parenthesized modifier: "(4)" → "4"
  if (quality.startsWith('(') && quality.endsWith(')')) {
    quality = quality.slice(1, -1)
  }
  return { root: m[1], quality, bass }
}

export function SongRenderer({
  content,
  transposeOffset = 0,
  columns = 1,
  lyricsOnly = false,
  fontScale = 1,
  pageFlip = false,
  expandRepeats = false,
  className,
  errors,
  onJumpToLine,
  songKey,
  tempo,
}: SongRendererProps) {
  const { t } = useTranslation()
  const containerRef = useRef<HTMLDivElement>(null)

  // Use module-level cache — cache hits are instant even after component remount
  const html = useMemo(
    () => getCachedHtml(content, transposeOffset, expandRepeats ?? false),
    [content, transposeOffset, expandRepeats]
  )

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    // ── Clear previous injections ─────────────────────────────────────────────
    container.querySelectorAll('.section-badge, .song-meta-line').forEach(el => el.remove())
    container.querySelectorAll('.chorus-section, .section-header-row').forEach(el => {
      el.classList.remove('chorus-section', 'section-header-row')
    })

    // ── Track section names → letters + repeat counts ─────────────────────────
    const nameToLetter = new Map<string, string>()
    const letterCount  = new Map<string, number>()
    let nextIdx = 0

    function assignBadge(sectionName: string): { letter: string; count: number } {
      const key = sectionName.toLowerCase().trim()
      if (nameToLetter.has(key)) {
        const letter = nameToLetter.get(key)!
        const count = (letterCount.get(letter) ?? 0) + 1
        letterCount.set(letter, count)
        return { letter, count }
      }
      nextIdx++
      const letter = String.fromCharCode(64 + nextIdx) // A=65
      nameToLetter.set(key, letter)
      letterCount.set(letter, 1)
      return { letter, count: 1 }
    }

    function createBadge(letter: string, count: number): HTMLSpanElement {
      const badge = document.createElement('span')
      badge.className = 'section-badge'
      badge.textContent = count === 1 ? letter : `${letter}${count}`
      return badge
    }

    function injectBadge(anchor: Element, sectionName: string): void {
      const { letter, count } = assignBadge(sectionName)
      // Prepend inside anchor so badge + label text share the same inline baseline
      anchor.prepend(createBadge(letter, count))
    }

    // chordsheetjs splits a single {start_of_verse:}/{end_of_verse} section into
    // multiple sibling .paragraph elements wherever the source has a blank line
    // (e.g. between chorus stanzas), but only the first paragraph carries the
    // h3.label — and a comment/repeat directive placed right after {end_of_part}
    // (no blank line before it) merges straight into the last content paragraph.
    // So the chorus bar can't simply stop at a paragraph boundary: it has to walk
    // row-by-row across paragraphs and stop at the first row that starts a new
    // section (h3.label) or isn't sung content (.comment — repeat markers,
    // performance notes), which is the real end of the section.
    function nextRow(row: HTMLElement): HTMLElement | null {
      const sib = row.nextElementSibling
      if (sib?.classList.contains('row')) return sib as HTMLElement
      const para = row.closest<HTMLElement>('.paragraph')
      const nextPara = para?.nextElementSibling
      if (nextPara?.classList.contains('paragraph')) {
        return nextPara.querySelector<HTMLElement>(':scope > .row')
      }
      return null
    }

    function markChorusRows(fromRow: HTMLElement): void {
      let row: HTMLElement | null = nextRow(fromRow)
      while (row && !row.querySelector('h3.label') && !row.querySelector('.comment')) {
        row.classList.add('chorus-section')
        row = nextRow(row)
      }
    }

    // ── Process each paragraph in document order ──────────────────────────────
    container.querySelectorAll<HTMLElement>('.paragraph').forEach(para => {

      // Case 1: Directive-based sections — chordsheetjs outputs h3.label
      // Multiple named sections can share one paragraph (they merge).
      const labelEls = para.querySelectorAll<HTMLElement>('h3.label')
      if (labelEls.length > 0) {
        labelEls.forEach(labelEl => {
          const name = labelEl.textContent ?? ''
          injectBadge(labelEl, name)

          if (isChorusLabel(name)) {
            // Only add .chorus-section to rows if the paragraph doesn't already have
            // .chorus class (added by chordsheetjs for {start_of_chorus:} directives).
            // If .paragraph.chorus is present, the CSS rule handles the indent/bar.
            const labelPara = labelEl.closest<HTMLElement>('.paragraph')
            if (!labelPara?.classList.contains('chorus')) {
              const labelRow = labelEl.closest<HTMLElement>('.row')
              if (labelRow) {
                labelRow.classList.add('chorus-section')
                markChorusRows(labelRow)
              }
            }
          }
        })
        return
      }

      // Case 2: Bracket-notation section header
      // Pattern: first .row has a first column whose .chord is a non-chord name (e.g. Intro, Verse)
      // and whose .lyrics is empty. Subsequent chord columns (if any) are moved to a new row.
      const firstRow = para.querySelector<HTMLElement>(':scope > .row')
      if (!firstRow) return

      const cols = Array.from(firstRow.querySelectorAll<HTMLElement>(':scope > .column'))
      if (cols.length === 0) return

      const chordEl = cols[0].querySelector<HTMLElement>('.chord')
      const lyricsEl = cols[0].querySelector<HTMLElement>('.lyrics')
      if (!chordEl || !lyricsEl) return

      const chordText = chordEl.textContent?.trim() ?? ''
      if (!chordText || lyricsEl.textContent?.trim() !== '') return
      if (isKnownChord(chordText)) return

      firstRow.classList.add('section-header-row')
      const { letter, count } = assignBadge(chordText)
      firstRow.insertBefore(createBadge(letter, count), firstRow.firstChild)

      // If additional chord columns follow the section name, move them to a new row
      if (cols.length > 1) {
        const newRow = document.createElement('div')
        newRow.className = 'row'
        cols.slice(1).forEach(col => newRow.appendChild(col))
        firstRow.after(newRow)
      }

      if (isChorusLabel(chordText)) {
        para.classList.add('chorus-section')
        // Whole first paragraph is already covered by the class above; only
        // extend row-by-row from here into any continuation paragraphs.
        const rows = para.querySelectorAll<HTMLElement>(':scope > .row')
        const lastRow = rows[rows.length - 1]
        if (lastRow) markChorusRows(lastRow)
      }
    })

    // ── Chord processing pass ─────────────────────────────────────────────────
    container.querySelectorAll<HTMLElement>('.chord').forEach(el => {
      if (el.closest('.section-header-row')) return     // skip section names
      if (el.querySelector('span, sup')) return         // already processed

      let text = el.textContent?.trim() ?? ''
      if (!text) return

      // Parenthesised optional chords: "(Am)" → strip parens, add opacity class
      if (text.startsWith('(') && text.endsWith(')')) {
        text = text.slice(1, -1).trim()
        el.textContent = text
        el.classList.add('chord-optional')
      }

      if (!isKnownChord(text)) {
        // Not a chord — treat as inline performance instruction (e.g. "To Bridge")
        el.classList.add('chord-annotation')
        return
      }

      // Split into root + quality modifier (slightly smaller, slightly raised)
      const { root, quality, bass } = splitChordName(text)
      if (!quality && !bass) return                     // plain root like 'A', 'G'
      el.textContent = ''
      const rootSpan = document.createElement('span')
      rootSpan.textContent = root
      el.appendChild(rootSpan)
      if (quality) {
        const qSpan = document.createElement('span')
        qSpan.className = 'chord-quality'
        qSpan.textContent = quality
        el.appendChild(qSpan)
      }
      if (bass) {
        const bSpan = document.createElement('span')
        bSpan.className = 'chord-bass'
        bSpan.textContent = bass
        el.appendChild(bSpan)
      }
    })
    // ── Merge empty-chord columns into their predecessor ────────────────────
    // chordsheetjs splits long lyrics text at the first word boundary, creating
    // extra columns with empty chords.  E.g. [F]hello world → col(F,"hello ")
    // + col("","world").  This creates tiny columns that wrap awkwardly on
    // narrow screens.  Merge the empty-chord column's lyrics back into the
    // predecessor so the text stays in a single column.
    container.querySelectorAll<HTMLElement>('.row').forEach(row => {
      const cols = Array.from(row.querySelectorAll<HTMLElement>(':scope > .column'))
      for (let i = cols.length - 1; i >= 1; i--) {
        const chordEl = cols[i].querySelector('.chord')
        if (chordEl && chordEl.textContent?.trim() === '') {
          const prevLyricsEl = cols[i - 1].querySelector('.lyrics')
          const thisLyricsEl = cols[i].querySelector('.lyrics')
          if (prevLyricsEl && thisLyricsEl) {
            prevLyricsEl.textContent = (prevLyricsEl.textContent ?? '') + (thisLyricsEl.textContent ?? '')
          }
          cols[i].remove()
        }
      }
    })

    // ── Convert columns to native <ruby> elements for inline text flow ────────
    // CSS flex columns force sub-column splitting on narrow screens.  Native
    // <ruby> elements flow inline in the block row so lyrics from different
    // chord positions share one text flow and wrap together at real word
    // boundaries.  ruby-align:start (set in CSS) anchors each chord to the
    // left edge of its base text, matching chord-sheet notation conventions.
    //
    // Safari/WebKit treats display:ruby as an atomic inline box — adjacent ruby
    // elements have no break opportunity between them and lines overflow into
    // the next CSS column.  We insert a <wbr> (word-break opportunity) after
    // each chord position (except the last in the row) so the browser can wrap
    // the line at chord-position boundaries when the column width is exceeded
    // (except where the chord sits inside a word, which must not break).
    // Text inside a ruby can't wrap either, so each ruby's base holds only the
    // first word(s) of its lyric run; the rest follows as plain, wrappable text
    // (see splitRubyBase).
    container.querySelectorAll<HTMLElement>('.row').forEach(row => {
      if (row.classList.contains('section-header-row')) return
      const cols = Array.from(row.querySelectorAll<HTMLElement>(':scope > .column'))
      if (cols.length > 0) row.classList.add('lyric-row')   // see .lyric-row in index.css
      // Chord-only rows (e.g. an instrumental "[Em] [D] [Cmaj7]" line) have no
      // lyrics at all -- chordsheetjs drops the spaces between brackets, leaving
      // every column's lyrics empty. Browsers size a ruby's box to fit the wider
      // of base/rt (here, the rt), so adjacent rubies abut with exactly 0px
      // between them -- the base's width contributes nothing, so padding its
      // text doesn't help. Give the ruby element itself a margin-right instead,
      // only for chord-only rows -- a normal lyric line must never get extra
      // spacing injected between chord stacks like [C][G]word.
      const isChordOnlyRow = cols.every(col => (col.querySelector('.lyrics')?.textContent ?? '') === '')
      cols.forEach((col, idx) => {
        const chordEl  = col.querySelector('.chord')
        const lyricsEl = col.querySelector('.lyrics')
        const [base, rest] = splitRubyBase(lyricsEl?.textContent ?? '', chordEl?.textContent?.trim() ?? '')
        const ruby = document.createElement('ruby')
        ruby.appendChild(document.createTextNode(base))
        const rt = document.createElement('rt')
        rt.className = 'chord'
        if (chordEl) {
          chordEl.classList.forEach(cls => { if (cls !== 'chord') rt.classList.add(cls) })
          rt.innerHTML = chordEl.innerHTML   // preserves quality/bass child spans
        }
        ruby.appendChild(rt)
        if (isChordOnlyRow && idx < cols.length - 1) {
          ruby.style.marginRight = '0.75em'
        }
        col.replaceWith(ruby)
        let last: ChildNode = ruby
        if (rest) {
          const span = document.createElement('span')
          span.className = 'lyric-rest'
          span.textContent = rest
          ruby.after(span)
          last = span
        }
        // No break opportunity where a chord sits inside a word
        // ("[A]Herrlich[D]keit"): the two runs must stay on one line.
        const nextLyrics = cols[idx + 1]?.querySelector('.lyrics')?.textContent ?? ''
        const midWord = /\S$/.test(base + rest) && /^\S/.test(nextLyrics)
        if (idx < cols.length - 1 && !midWord) {
          last.after(document.createElement('wbr'))
        }
      })
    })

    // ── Pass 2: Repeat indicators (↺ SectionName) → look up section letter ───
    // These are injected by preprocessChordPro from {repeat: SectionName}.
    // Since Pass 1 has already assigned letters to real sections, we can now
    // look up the section name, increment its count, and inject a repeat badge.
    container.querySelectorAll<HTMLElement>('.comment').forEach(commentEl => {
      const text = commentEl.textContent?.trim() ?? ''
      if (!text.startsWith('↺')) return
      // Extract section name: strip "↺ " prefix and optional " ×N" suffix
      const sectionName = text.replace(/^↺\s*/, '').replace(/\s+×\d+\s*$/, '').trim()
      if (!sectionName) return
      let key = sectionName.toLowerCase().trim()
      // Alias fallback: if the repeat refers to a chorus term not in the map,
      // try all known chorus terms (handles multi-language: "Refrän" → "chorus").
      if (!nameToLetter.has(key) && isChorusLabel(sectionName)) {
        for (const term of CHORUS_TERMS) {
          if (nameToLetter.has(term)) { key = term; break }
        }
      }
      if (!nameToLetter.has(key)) return
      const letter = nameToLetter.get(key)!
      const count = (letterCount.get(letter) ?? 1) + 1
      letterCount.set(letter, count)
      // Prepend inside the comment so badge + ↺ text share the same inline baseline
      commentEl.prepend(createBadge(letter, count))
    })

    // ── Inline chord comments (from {inline:} directive) ─────────────────────
    // The preprocessor converts {inline: | [C] / / / |} to a {comment:} line
    // with chord names wrapped in «guillemet» markers. We expand those into
    // chord-styled <span>s so everything sits on the same baseline as | and /.
    const originalKey = spellingKey(content)
    container.querySelectorAll<HTMLElement>('.comment').forEach(commentEl => {
      const text = commentEl.textContent ?? ''
      if (!text.includes('«')) return
      commentEl.classList.add('inline-chord-comment')
      // Split on «ChordName» markers using textContent (avoids &laquo; entity issues)
      // Odd indices are chord names, even indices are plain text (|, /, spaces)
      const parts = text.split(/«([^»]*)»/)
      commentEl.textContent = ''
      parts.forEach((part, i) => {
        if (i % 2 === 1) {
          const span = document.createElement('span')
          span.className = 'chord inline-chord'
          let chordText = part
          if (chordText.startsWith('(') && chordText.endsWith(')')) {
            chordText = chordText.slice(1, -1).trim()
            span.classList.add('chord-optional')
          }
          // Transpose inline chords using the same offset as the rendered song
          span.textContent = transposeOffset !== 0 ? transposeChordName(chordText, transposeOffset, originalKey) : chordText
          commentEl.appendChild(span)
        } else {
          commentEl.appendChild(document.createTextNode(part))
        }
      })
    })
    // ── Song meta (key + tempo) below title/subtitle ──────────────────────────
    if (songKey || (tempo ?? 0) > 0) {
      const meta = document.createElement('div')
      meta.className = 'song-meta-line'
      const parts: string[] = []
      if (songKey) parts.push(songKey)
      if (tempo && tempo > 0) parts.push(`♩\u202f${tempo}`)
      meta.textContent = parts.join(' · ')
      const anchor = container.querySelector<HTMLElement>('h2') ?? container.querySelector<HTMLElement>('h1')
      if (anchor) {
        anchor.after(meta)
      } else {
        container.insertBefore(meta, container.firstChild)
      }
    }
  }, [html, songKey, tempo, transposeOffset])

  // ── Chord spacing (layout-dependent — see spaceChords) ─────────────────────
  // Runs after the DOM pass above (effects run in declaration order) and again
  // whenever the layout can change: zoom, columns, lyrics-only, container width
  // and the web fonts finishing loading (chord widths change with the font).
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let frame = 0
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => spaceChords(container))
    }
    spaceChords(container)
    let cancelled = false
    document.fonts?.ready.then(() => { if (!cancelled) schedule() })
    let lastWidth = container.clientWidth
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      // Only width changes re-wrap lines; the height changes with our own spacing.
      if (container.clientWidth === lastWidth) return
      lastWidth = container.clientWidth
      schedule()
    })
    observer?.observe(container)
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [html, songKey, tempo, transposeOffset, fontScale, columns, lyricsOnly, pageFlip])

  return (
    <>
    {errors && errors.length > 0 && (
      <div className="mx-4 mt-3 mb-1 bg-red-900/20 border border-red-700/40 rounded-lg overflow-hidden text-sm">
        <div className="flex items-center gap-2 px-3 py-2 bg-red-900/30 text-red-300 font-medium">
          <AlertTriangle size={14} />
          {t('lint.errorCount', { count: errors.length })}
        </div>
        <ul className="divide-y divide-red-900/20">
          {errors.map((err, i) => (
            <li key={i} className="flex items-start gap-3 px-3 py-2">
              <span className="text-red-400 font-mono text-xs shrink-0 mt-0.5">{t('lint.line', { line: err.line })}</span>
              <div className="flex-1 min-w-0">
                <div className="text-red-200 text-xs">{t(`lint.${err.code}`)}</div>
                <div className="text-red-400/70 font-mono text-xs truncate mt-0.5">{err.text}</div>
              </div>
              {onJumpToLine && (
                <button
                  onClick={() => onJumpToLine(err.line)}
                  className="shrink-0 text-xs text-chord hover:text-chord/80 transition-colors mt-0.5"
                >
                  {t('lint.fix')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    )}
    <div
      ref={containerRef}
      className={clsx(
        'chordpro-output',
        `chordpro-columns-${columns}`,
        lyricsOnly && 'lyrics-only',
        pageFlip && 'page-flip',
        className
      )}
      style={{ fontSize: `${fontScale}rem` }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
    </>
  )
}
