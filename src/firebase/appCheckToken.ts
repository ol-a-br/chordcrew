/**
 * App Check tokens live 60 minutes and the SDK hands one out until its last
 * second, so a request could leave with a token that is expired on arrival —
 * the 5-minute update check hits exactly that moment. Call ensureAppCheck()
 * before talking to Firebase: it renews a token that is about to expire, and
 * reports why none is available (content blocker, filtered network, …).
 *
 * It never throws and never blocks the caller for long: whether a request
 * without a token is served is the server's decision (monitor vs. enforce, see
 * docs/deployment.md).
 */

import { getToken } from 'firebase/app-check'
import { appCheck } from '@/firebase'
import { logDiag } from '@/utils/diagLog'

export type AppCheckResult =
  | { ok: true; token?: string }   // no token when App Check isn't configured
  | { ok: false; code: string }

// Longer than the 5-minute update check, so a token is always renewed in time
const RENEW_BEFORE_MS = 10 * 60_000

let failing = false

export async function ensureAppCheck(timeoutMs = 10_000): Promise<AppCheckResult> {
  if (!appCheck) return { ok: true }
  const request = (force: boolean) =>
    withTimeout(getToken(appCheck!, force), timeoutMs).then(r => r.token)
  try {
    let token = await request(false)
    if (msUntilExpiry(token) < RENEW_BEFORE_MS) {
      const current = token
      token = await request(true).catch(err => {
        if (msUntilExpiry(current) > 0) return current  // still good for now
        throw err
      })
    }
    if (failing) logDiag('appcheck', 'info', 'App verification works again')
    failing = false
    return { ok: true, token }
  } catch (err) {
    // The update check runs every few minutes: log the change, not every attempt
    if (!failing) logDiag('appcheck', 'warn', 'App verification failed', err)
    failing = true
    return { ok: false, code: codeOf(err) }
  }
}

/** Time left according to the token itself; unreadable tokens are left to the SDK. */
export function msUntilExpiry(token: string, now = Date.now()): number {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { exp } = JSON.parse(atob(payload)) as { exp?: unknown }
    return typeof exp === 'number' ? exp * 1000 - now : Infinity
  } catch {
    return Infinity
  }
}

function codeOf(err: unknown): string {
  const { code, name } = (err ?? {}) as { code?: unknown; name?: unknown }
  return String(code ?? name ?? 'unknown')
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`No App Check token after ${ms} ms`), { code: 'timeout' })), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
