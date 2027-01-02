import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ensureAppCheck = vi.fn()
vi.mock('@/firebase/appCheckToken', () => ({ ensureAppCheck: () => ensureAppCheck() }))

import { SyncSteps } from './syncSteps'
import { readDiag, clearDiag } from '@/utils/diagLog'

beforeEach(() => {
  vi.useFakeTimers()
  clearDiag()
  ensureAppCheck.mockReset().mockResolvedValue({ ok: true })
})
afterEach(() => { vi.useRealTimers() })

describe('SyncSteps', () => {
  it('adds up the time of steps with the same name', async () => {
    const steps = new SyncSteps()
    for (const [name, ms] of [['load', 200], ['save', 50], ['load', 300], ['save', 5]] as const) {
      await steps.begin(name)
      vi.advanceTimersByTime(ms)
    }
    expect(steps.summary()).toBe('app check 0 ms, load 500 ms, save 55 ms')
    expect(steps.elapsed()).toBe(555)
  })

  it('renews the app verification before every step', async () => {
    const steps = new SyncSteps()
    await steps.begin('upload')
    await steps.begin('load')
    expect(ensureAppCheck).toHaveBeenCalledTimes(2)
  })

  it('does not wait for the app verification again once it failed', async () => {
    ensureAppCheck.mockResolvedValueOnce({ ok: true }).mockResolvedValue({ ok: false, code: 'timeout' })
    const steps = new SyncSteps()
    for (const name of ['upload', 'load', 'save']) await steps.begin(name)
    expect(ensureAppCheck).toHaveBeenCalledTimes(2)
    expect(steps.appCheck).toEqual({ ok: false, code: 'timeout' })
    expect(readDiag().map(e => e.message)).toEqual(['Syncing without app verification'])
  })

  it('leaves a trace in the log while a slow sync is still running', async () => {
    const steps = new SyncSteps()
    await steps.begin('load')
    vi.advanceTimersByTime(59_000)
    await steps.begin('save')
    expect(readDiag()).toEqual([])
    vi.advanceTimersByTime(2_000)
    await steps.begin('team load')
    await steps.begin('team save')
    expect(readDiag()).toHaveLength(1)
    expect(readDiag()[0]).toMatchObject({
      message: 'Still syncing after 61000 ms, next: team load',
      detail: 'app check 0 ms, load 59000 ms, save 2000 ms, team load 0 ms',
    })
  })
})
