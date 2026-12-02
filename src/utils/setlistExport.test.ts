import { describe, it, expect } from 'vitest'
import { buildSetlistRichText } from './setlistExport'

const labels = { tempo: (bpm: number) => `${bpm} BPM` }

describe('buildSetlistRichText', () => {
  it('numbers songs, skips dividers in numbering, includes key/tempo/notes', () => {
    const { html, text } = buildSetlistRichText({
      name: 'Sunday',
      date: '2026-12-06',
      entries: [
        { type: 'divider', name: 'Opening' },
        { type: 'song', title: 'Way Maker', artist: 'Sinach', key: 'E', tempo: 68, notes: 'start soft' },
        { type: 'divider', name: 'Response' },
        { type: 'song', title: 'Holy Forever', key: 'C' },
      ],
    }, labels)
    expect(text).toBe(
      'Sunday – 2026-12-06\n\n' +
      'Opening\n1. Way Maker – Sinach (E, 68 BPM)\n   start soft\n\n' +
      'Response\n2. Holy Forever (C)',
    )
    expect(html).toContain('<p><b>Sunday</b> – 2026-12-06</p>')
    expect(html).toContain('1. <b>Way Maker</b> – Sinach (E, 68 BPM)<br>&nbsp;&nbsp;&nbsp;<i>start soft</i>')
    expect(html).toContain('<p><b><u>Response</u></b><br>2. <b>Holy Forever</b> (C)</p>')
  })

  it('escapes HTML in titles and notes', () => {
    const { html } = buildSetlistRichText({
      name: 'A & B',
      entries: [{ type: 'song', title: '<Song>', notes: 'x "y"' }],
    }, labels)
    expect(html).toContain('<b>A &amp; B</b>')
    expect(html).toContain('<b>&lt;Song&gt;</b>')
    expect(html).toContain('<i>x &quot;y&quot;</i>')
  })
})
