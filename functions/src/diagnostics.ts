/**
 * Problems reported by the app: a failed sync or a failed app verification.
 * iPads have no usable console and Firestore logs no callers, so this is the
 * only way to see on the server who is affected and on which device.
 * Logs Explorer → jsonPayload.message="clientProblem". Codes only, no content.
 */

import * as functions from 'firebase-functions/v1'
import { callerInfo, shortText } from './appCheck'

export const reportProblem = functions
  .region('europe-west1')
  // Never enforces App Check: devices that can't pass it are what it is for.
  .runWith({ timeoutSeconds: 10, maxInstances: 2, enforceAppCheck: false })
  .https.onCall((data, context) => {
    if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Sign in required.')
    const { kind, codes } = (data ?? {}) as { kind?: unknown; codes?: unknown }
    functions.logger.warn('clientProblem', {
      kind: kind === 'appCheck' ? 'appCheck' : 'sync',
      codes: (Array.isArray(codes) ? codes : []).slice(0, 10).map(shortText).filter(Boolean),
      status: context.app ? 'verified' : 'missing',
      ...callerInfo(data, context.auth.uid),
    })
    return { ok: true }
  })
