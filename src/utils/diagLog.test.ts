import { describe, it, expect, beforeEach, vi } from 'vitest'
import { logDiag, readDiag, clearDiag, formatDiag, subscribeDiag } from './diagLog'

describe('diagLog', () => {
  beforeEach(() => {
    clearDiag()
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('records entries with area, level and detail', () => {
    logDiag('churchtools', 'error', 'GET /whoami failed', new Error('HTTP 404'))
    const [entry] = readDiag()
    expect(entry).toMatchObject({ area: 'churchtools', level: 'error', message: 'GET /whoami failed', detail: 'Error: HTTP 404' })
  })

  it('keeps only the most recent 100 entries', () => {
    for (let i = 0; i < 120; i++) logDiag('sync', 'info', `entry ${i}`)
    const entries = readDiag()
    expect(entries).toHaveLength(100)
    expect(entries[0].message).toBe('entry 20')
    expect(entries[99].message).toBe('entry 119')
  })

  it('includes a Firebase error code in the detail', () => {
    const err = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })
    logDiag('sync', 'warn', 'team download failed', err)
    expect(readDiag()[0].detail).toBe('Error (permission-denied): Missing or insufficient permissions.')
  })

  it('notifies subscribers and formats as plain text', () => {
    const fn = vi.fn()
    const unsubscribe = subscribeDiag(fn)
    logDiag('sync', 'info', 'sync finished', { uploaded: 2 })
    unsubscribe()
    logDiag('sync', 'info', 'not seen')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(formatDiag(readDiag().slice(0, 1))).toMatch(/^\d{4}-\d\d-\d\dT.* INFO \[sync\] sync finished — \{"uploaded":2\}$/)
  })

  it('survives corrupt storage', () => {
    localStorage.setItem('chordcrew-diag-log', '{not json')
    expect(readDiag()).toEqual([])
    logDiag('sync', 'info', 'after corruption')
    expect(readDiag()).toHaveLength(1)
  })
})
