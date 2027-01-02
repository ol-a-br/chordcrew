import { describe, it, expect, vi, beforeEach } from 'vitest'

const getToken = vi.fn()
vi.mock('firebase/app-check', () => ({ getToken: (...args: unknown[]) => getToken(...args) }))
vi.mock('@/firebase', () => ({ appCheck: {} }))

import { ensureAppCheck, msUntilExpiry } from './appCheckToken'
import { readDiag, clearDiag } from '@/utils/diagLog'

const MIN = 60_000
const jwt = (minutesLeft: number) =>
  `h.${btoa(JSON.stringify({ sub: 'äpp?>'.normalize('NFKD').replace(/[^\x20-\x7e]/g, ''), exp: Math.round((Date.now() + minutesLeft * MIN) / 1000) })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`
const failure = Object.assign(new Error('ReCAPTCHA error.'), { code: 'appCheck/recaptcha-error' })

beforeEach(() => { getToken.mockReset(); clearDiag() })

describe('ensureAppCheck', () => {
  it('uses a token that is good for a while', async () => {
    const token = jwt(50)
    getToken.mockResolvedValue({ token })
    expect(await ensureAppCheck()).toEqual({ ok: true, token })
    expect(getToken).toHaveBeenCalledTimes(1)
  })

  it('renews a token before the next update check could find it expired', async () => {
    const renewed = jwt(60)
    getToken.mockImplementation(async (_: unknown, force: boolean) => ({ token: force ? renewed : jwt(5) }))
    expect(await ensureAppCheck()).toEqual({ ok: true, token: renewed })
  })

  it('keeps the old token if the renewal fails while it is still valid', async () => {
    const old = jwt(5)
    getToken.mockImplementation(async (_: unknown, force: boolean) => { if (force) throw failure; return { token: old } })
    expect(await ensureAppCheck()).toEqual({ ok: true, token: old })
  })

  it('reports the reason, and logs a lasting failure once', async () => {
    getToken.mockRejectedValue(failure)
    expect(await ensureAppCheck()).toEqual({ ok: false, code: 'appCheck/recaptcha-error' })
    await ensureAppCheck()
    expect(readDiag().filter(e => e.area === 'appcheck')).toHaveLength(1)
    getToken.mockResolvedValue({ token: jwt(50) })
    await ensureAppCheck()
    expect(readDiag().pop()?.message).toBe('App verification works again')
  })

  it('does not wait forever for a blocked reCAPTCHA', async () => {
    getToken.mockReturnValue(new Promise(() => {}))
    expect(await ensureAppCheck(20)).toEqual({ ok: false, code: 'timeout' })
  })
})

describe('msUntilExpiry', () => {
  it('leaves tokens it cannot read to the SDK', () => {
    expect(msUntilExpiry('opaque')).toBe(Infinity)
    expect(msUntilExpiry(`h.${btoa('{}')}.s`)).toBe(Infinity)
  })
})
