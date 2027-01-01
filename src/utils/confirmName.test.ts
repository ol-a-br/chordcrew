import { describe, it, expect } from 'vitest'
import { confirmsName } from './confirmName'

describe('confirmsName', () => {
  it('needs the whole name', () => {
    expect(confirmsName('Worship Band', 'Worship Band')).toBe(true)
    for (const typed of ['', ' ', 'W', 'Worship', 'Worship Ban', 'Worship Band 2', 'delete']) {
      expect(confirmsName(typed, 'Worship Band')).toBe(false)
    }
  })

  it('accepts what tablet keyboards make of it', () => {
    expect(confirmsName(' worship  band ', 'Worship Band')).toBe(true)
    expect(confirmsName('Andi\u2019s \u201EBand\u201C \u2013 Nord', `Andi's "Band" - Nord`)).toBe(true)
    expect(confirmsName('Gru\u0308n', 'Gr\u00FCn')).toBe(true)
  })

  it('is never satisfied by an empty field, even for a blank name', () => {
    expect(confirmsName('', '')).toBe(false)
    expect(confirmsName(' ', ' ')).toBe(false)
  })
})
