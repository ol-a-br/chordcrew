/** Calls to the Cloud Functions (functions/src). */

import { getFunctions, httpsCallable } from 'firebase/functions'
import { app } from '@/firebase'
import { clientInfo } from '@/utils/clientInfo'
import { ensureAppCheck } from './appCheckToken'

const REGION = 'europe-west1'

/**
 * `client` goes into the server log (callerInfo() in functions/src/appCheck.ts),
 * so that a failing device can be found without having it at hand.
 */
export async function callFunction<Res>(name: string, data: object, timeout?: number): Promise<Res> {
  if (!app) throw new Error('Firebase not configured')
  const appCheck = await ensureAppCheck()
  const client = { ...clientInfo(), ...(appCheck.ok ? {} : { appCheck: appCheck.code }) }
  const fn = httpsCallable<object, Res>(getFunctions(app, REGION), name, timeout ? { timeout } : undefined)
  return (await fn({ ...data, client })).data
}

/**
 * Tell the server log that something failed on this device. Error codes only —
 * never names, messages or content. Fire and forget: must not disturb the app.
 */
export function reportProblem(kind: 'sync' | 'appCheck', codes: string[]): void {
  callFunction('reportProblem', { kind, codes }).catch(() => { /* offline, or not deployed yet */ })
}
