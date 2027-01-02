import { describe, it, expect } from 'vitest'
import { callerInfo, shortText } from './appCheck'

describe('callerInfo', () => {
  it('takes the uid from the verified sign-in, never from the client', () => {
    expect(callerInfo({ uid: 'forged', client: { uid: 'forged', device: 'iPad, Safari', build: '2027-01-02T10:00', appCheck: 'timeout' } }, 'real'))
      .toEqual({ uid: 'real', device: 'iPad, Safari', build: '2027-01-02T10:00', reason: 'timeout' })
  })

  it('copes with app versions that send no client info, and with nonsense', () => {
    for (const data of [undefined, null, 'x', {}, { client: null }, { client: 'x' }, { client: { device: {} } }]) {
      expect(callerInfo(data, undefined)).toEqual({ uid: undefined, device: undefined, build: undefined, reason: undefined })
    }
  })
})

describe('shortText', () => {
  it('keeps log lines short and on one line', () => {
    expect(shortText('a\nb\u202e' + 'c'.repeat(100))).toBe('ab' + 'c'.repeat(58))
    expect(shortText('\n')).toBeUndefined()
  })
})
