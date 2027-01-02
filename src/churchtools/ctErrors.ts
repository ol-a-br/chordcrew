import i18n from '@/i18n'

/**
 * Turns a failed ChurchTools request into a message the user can act on.
 *
 * Requests go app → ctProxy (Cloud Function) → ChurchTools, so a failure can
 * come from three places, told apart by the response body:
 *   - the network / browser (fetch throws: offline, proxy unreachable, timeout)
 *   - the proxy itself: `{ error }` (ChordCrew sign-in, App Check, bad URL,
 *     ChurchTools unreachable → 502)
 *   - ChurchTools: `{ message, translatedMessage, messageKey }`
 */

export type CtFailure =
  | { kind: 'network'; reason: string }
  | { kind: 'timeout'; seconds: number }
  | { kind: 'http'; status: number; proxyError?: string; ctMessage?: string; ctMessageKey?: string }

export type CtErrorCode =
  | 'network' | 'timeout' | 'appSession' | 'appCheck' | 'badUrl' | 'unreachable'
  | 'tokenRejected' | 'forbidden' | 'notFound' | 'server' | 'other'

/** Pure classification — exported for tests. */
export function classifyCtFailure(f: CtFailure): CtErrorCode {
  if (f.kind === 'network') return 'network'
  if (f.kind === 'timeout') return 'timeout'
  const { status, proxyError } = f
  if (proxyError) {
    // Errors produced by functions/src/ctProxy.ts before ChurchTools is called
    if (status === 401 && /app verification/i.test(proxyError)) return 'appCheck'
    if (status === 401) return 'appSession'
    if (status === 400 || status === 403) return 'badUrl'
    if (status === 502) return 'unreachable'
    return 'other'
  }
  if (status === 401) return 'tokenRejected'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'notFound'
  if (status >= 500) return 'server'
  return 'other'
}

export class CtApiError extends Error {
  readonly code: CtErrorCode
  /** Technical one-liner for the diagnostics log, e.g. "GET /whoami → HTTP 404 (error.notfound)" */
  readonly detail: string
  readonly status?: number

  constructor(failure: CtFailure, ctx: { method: string; path: string; baseUrl: string }) {
    const code = classifyCtFailure(failure)
    super(ctErrorMessage(code, failure, ctx))
    this.name = 'CtApiError'
    this.code = code
    this.status = failure.kind === 'http' ? failure.status : undefined
    this.detail = describeFailure(failure, ctx)
  }
}

function ctErrorMessage(code: CtErrorCode, f: CtFailure, ctx: { path: string; baseUrl: string }): string {
  const status = f.kind === 'http' ? f.status : 0
  const reason = f.kind === 'http'
    ? (f.ctMessage || f.proxyError || `HTTP ${f.status}`)
    : f.kind === 'network' ? f.reason : ''
  return i18n.t(`ct.errors.${code}`, {
    status,
    reason,
    path: ctx.path,
    url: ctx.baseUrl,
    seconds: f.kind === 'timeout' ? f.seconds : 0,
  })
}

function describeFailure(f: CtFailure, ctx: { method: string; path: string; baseUrl: string }): string {
  let host = ctx.baseUrl
  try { host = new URL(ctx.baseUrl).hostname } catch { /* keep as entered */ }
  const where = `${ctx.method} ${ctx.path} @ ${host}`
  if (f.kind === 'network') return `${where} → network error: ${f.reason}`
  if (f.kind === 'timeout') return `${where} → no answer after ${f.seconds}s`
  const source = f.proxyError ? 'proxy' : 'ChurchTools'
  const msg = f.proxyError ?? f.ctMessage
  return `${where} → HTTP ${f.status} from ${source}${f.ctMessageKey ? ` (${f.ctMessageKey})` : ''}${msg ? `: ${msg}` : ''}`
}
