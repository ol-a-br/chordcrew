/**
 * Firebase App Check for the Cloud Functions.
 *
 * Rollout happens in two phases (docs/deployment.md):
 *   1. monitor — ENFORCE_APP_CHECK=false: requests without an App Check token
 *      are still served, so the Firebase console can show how much traffic is
 *      verified before anything is blocked. Invalid tokens are always rejected.
 *   2. enforce — ENFORCE_APP_CHECK=true in functions/.env: requests must carry
 *      a valid token from the ChordCrew web app.
 */

import { getAppCheck } from 'firebase-admin/app-check'
import * as functions from 'firebase-functions/v1'

export const ENFORCE_APP_CHECK = process.env.ENFORCE_APP_CHECK === 'true'

export type AppCheckStatus = 'verified' | 'missing' | 'invalid'

/**
 * One structured log line per request. The Firebase console has no App Check
 * metrics for Cloud Functions, so this is how to tell whether enforcing would
 * block real users, and whose: Logs Explorer → jsonPayload.message="appcheck".
 */
export function logAppCheck(fn: string, status: AppCheckStatus, caller: CallerInfo): void {
  functions.logger.info('appcheck', { fn, status, enforced: ENFORCE_APP_CHECK, ...caller })
}

export interface CallerInfo { uid?: string; device?: string; build?: string; reason?: string }

/**
 * Who called, for the log: the uid is verified, the rest is what the app says
 * about itself (`client`, src/firebase/callable.ts) and must not be trusted.
 */
export function callerInfo(data: unknown, uid: string | undefined): CallerInfo {
  const client = ((data as { client?: unknown } | null)?.client ?? {}) as Record<string, unknown>
  return { uid, device: shortText(client.device), build: shortText(client.build), reason: shortText(client.appCheck) }
}

/** Text from a client, safe to log: printable ASCII, limited length. */
export function shortText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.replace(/[^\x20-\x7e]/g, '').slice(0, 60) || undefined : undefined
}

/** Check the X-Firebase-AppCheck header of a plain HTTP (onRequest) function. */
export async function appCheckAllows(fn: string, token: string | undefined, caller: CallerInfo): Promise<boolean> {
  let status: AppCheckStatus = 'missing'
  if (token) {
    try {
      await getAppCheck().verifyToken(token)
      status = 'verified'
    } catch {
      status = 'invalid'
    }
  }
  logAppCheck(fn, status, caller)
  return status === 'verified' || (status === 'missing' && !ENFORCE_APP_CHECK)
}
