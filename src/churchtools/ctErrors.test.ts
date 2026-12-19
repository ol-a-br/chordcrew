import { describe, it, expect } from 'vitest'
import i18n from '@/i18n'
import { classifyCtFailure, CtApiError } from './ctErrors'
import { normaliseChurchUrl } from './ChurchToolsContext'

const ctx = { method: 'GET', path: '/whoami', baseUrl: 'https://mychurch.church.tools' }

describe('classifyCtFailure', () => {
  it('tells proxy errors from ChurchTools errors', () => {
    // functions/src/ctProxy.ts answers with { error }
    expect(classifyCtFailure({ kind: 'http', status: 401, proxyError: 'Sign in required' })).toBe('appSession')
    expect(classifyCtFailure({ kind: 'http', status: 401, proxyError: 'App verification failed' })).toBe('appCheck')
    expect(classifyCtFailure({ kind: 'http', status: 403, proxyError: 'Target must be https://<name>.church.tools' })).toBe('badUrl')
    expect(classifyCtFailure({ kind: 'http', status: 400, proxyError: 'Invalid X-CT-Base-URL' })).toBe('badUrl')
    expect(classifyCtFailure({ kind: 'http', status: 502, proxyError: 'ChurchTools is not reachable' })).toBe('unreachable')
    expect(classifyCtFailure({ kind: 'http', status: 404, proxyError: 'Unsupported ChurchTools route' })).toBe('other')
    // ChurchTools answers with { message, translatedMessage, messageKey }
    expect(classifyCtFailure({ kind: 'http', status: 401, ctMessage: 'No valid token' })).toBe('tokenRejected')
    expect(classifyCtFailure({ kind: 'http', status: 403 })).toBe('forbidden')
    expect(classifyCtFailure({ kind: 'http', status: 404, ctMessageKey: 'error.notfound' })).toBe('notFound')
    expect(classifyCtFailure({ kind: 'http', status: 503 })).toBe('server')
    expect(classifyCtFailure({ kind: 'http', status: 422 })).toBe('other')
  })

  it('classifies network failures and timeouts', () => {
    expect(classifyCtFailure({ kind: 'network', reason: 'Load failed' })).toBe('network')
    expect(classifyCtFailure({ kind: 'timeout', seconds: 25 })).toBe('timeout')
  })
})

describe('CtApiError', () => {
  it('carries a user message and a technical detail line', async () => {
    await i18n.changeLanguage('en')
    const err = new CtApiError({
      kind: 'http', status: 401,
      ctMessage: 'Die Session ist abgelaufen, bitte logge dich erneut ein.',
      ctMessageKey: 'exception.unauthorized',
    }, ctx)
    expect(err.code).toBe('tokenRejected')
    expect(err.status).toBe(401)
    expect(err.message).toContain('Die Session ist abgelaufen')
    expect(err.message).toContain('new login token')
    expect(err.detail).toBe(
      'GET /whoami @ mychurch.church.tools → HTTP 401 from ChurchTools (exception.unauthorized): Die Session ist abgelaufen, bitte logge dich erneut ein.'
    )
  })

  it('names the church URL on a 404 so a wrong address is easy to spot', async () => {
    await i18n.changeLanguage('en')
    const err = new CtApiError({ kind: 'http', status: 404 }, ctx)
    expect(err.message).toContain('https://mychurch.church.tools')
    expect(err.message).toContain('/whoami')
    expect(err.detail).toBe('GET /whoami @ mychurch.church.tools → HTTP 404 from ChurchTools')
  })

  it('describes network errors and timeouts', () => {
    expect(new CtApiError({ kind: 'network', reason: 'Load failed' }, ctx).detail)
      .toBe('GET /whoami @ mychurch.church.tools → network error: Load failed')
    expect(new CtApiError({ kind: 'timeout', seconds: 25 }, ctx).detail)
      .toBe('GET /whoami @ mychurch.church.tools → no answer after 25s')
  })
})

describe('normaliseChurchUrl', () => {
  it('reduces pasted addresses to the https origin', () => {
    expect(normaliseChurchUrl('https://mychurch.church.tools')).toBe('https://mychurch.church.tools')
    expect(normaliseChurchUrl('  https://mychurch.church.tools/api/ ')).toBe('https://mychurch.church.tools')
    expect(normaliseChurchUrl('mychurch.church.tools')).toBe('https://mychurch.church.tools')
    expect(normaliseChurchUrl('https://mychurch.church.tools/?q=churchhome#x')).toBe('https://mychurch.church.tools')
    expect(normaliseChurchUrl('HTTPS://MyChurch.Church.Tools')).toBe('https://mychurch.church.tools')
  })

  it('rejects anything the proxy would refuse', () => {
    expect(normaliseChurchUrl('')).toBeNull()
    expect(normaliseChurchUrl('http://mychurch.church.tools')).toBeNull()
    expect(normaliseChurchUrl('https://example.com')).toBeNull()
    expect(normaliseChurchUrl('https://church.tools.evil.com')).toBeNull()
    expect(normaliseChurchUrl('not a url')).toBeNull()
  })
})
