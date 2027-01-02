/**
 * Follows one sync through its steps: renews the App Check token before each
 * step (a slow sync can outlive it) and measures how long each one takes.
 * iPads can't be profiled, so the times go to the diagnostics log — "load"
 * steps wait for the cloud, "save" steps for the device's own database, and
 * "team check" asks the cloud whether content really moved (see hasLeft).
 */

import { ensureAppCheck, type AppCheckResult } from '@/firebase/appCheckToken'
import { logDiag } from '@/utils/diagLog'

// A sync the user gives up on never logs its end: leave a trace along the way
const SLOW_MS = 60_000

export class SyncSteps {
  appCheck: AppCheckResult = { ok: true }
  private readonly times = new Map<string, number>()
  private readonly started = Date.now()
  private lastTrace = this.started
  private current: { name: string; since: number } | null = null

  /** End the running step and start the next one. Steps with the same name add up. */
  async begin(name: string): Promise<void> {
    if (this.appCheck.ok) {  // one failure is enough: every attempt can take 10 s
      this.measure('app check')
      this.appCheck = await ensureAppCheck()
      if (!this.appCheck.ok) logDiag('sync', 'warn', 'Syncing without app verification', this.appCheck.code)
    }
    this.measure(name)
    const now = Date.now()
    if (now - this.lastTrace < SLOW_MS) return
    this.lastTrace = now
    logDiag('sync', 'info', `Still syncing after ${this.elapsed()} ms, next: ${name}`, this.summary())
  }

  elapsed(): number {
    return Date.now() - this.started
  }

  /** "upload 120 ms, personal load 900 ms, …" */
  summary(): string {
    if (this.current) this.measure(this.current.name)
    return [...this.times].map(([name, ms]) => `${name} ${ms} ms`).join(', ')
  }

  private measure(next: string): void {
    const now = Date.now()
    if (this.current) {
      const { name, since } = this.current
      this.times.set(name, (this.times.get(name) ?? 0) + now - since)
    }
    this.current = { name: next, since: now }
  }
}
