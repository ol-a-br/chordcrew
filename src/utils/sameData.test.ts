import { describe, it, expect } from 'vitest'
import { sameData } from './sameData'

describe('sameData', () => {
  it('ignores key order and undefined fields', () => {
    expect(sameData({ id: '1', order: 2 }, { order: 2, id: '1', notes: undefined })).toBe(true)
  })

  it('compares nested records and lists', () => {
    expect(sameData({ a: { b: [1, 2] } }, { a: { b: [1, 2] } })).toBe(true)
    expect(sameData({ a: { b: [1, 2] } }, { a: { b: [2, 1] } })).toBe(false)
    expect(sameData({ tags: ['x'] }, { tags: ['x', 'y'] })).toBe(false)
  })

  it('tells different and missing records apart', () => {
    expect(sameData({ id: '1', name: 'Sunday' }, { id: '1', name: 'Easter' })).toBe(false)
    expect(sameData({ id: '1', date: '2027-01-03' }, { id: '1' })).toBe(false)
    expect(sameData({ id: '1' }, undefined)).toBe(false)
    expect(sameData({ n: null }, { n: undefined })).toBe(false)
    expect(sameData([], {})).toBe(false)
  })
})
