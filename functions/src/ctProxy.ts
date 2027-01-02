/**
 * ChurchTools API proxy (Hosting rewrite /ct-api/** → ctProxy).
 *
 * Browsers can't call ChurchTools directly (CORS), so the app sends its
 * requests here and the function forwards them. To keep this from being an
 * open relay:
 *   - callers must be signed-in ChordCrew users (Firebase ID token in
 *     X-Firebase-ID-Token; Authorization carries the ChurchTools token)
 *   - App Check token in X-Firebase-AppCheck (see appCheck.ts for rollout)
 *   - no CORS headers: only the app itself (same origin via the Hosting
 *     rewrite) can use it from a browser
 *   - the target must be https://<name>.church.tools, and only the API
 *     routes and methods the app actually uses are forwarded
 */

import * as functions from 'firebase-functions/v1'
import { getAuth } from 'firebase-admin/auth'
import { appCheckAllows } from './appCheck'

const CT_HOSTNAME_SUFFIX = '.church.tools'

// Every ChurchTools route used by src/churchtools/api.ts, with its methods.
const ALLOWED_ROUTES: Array<[RegExp, string[]]> = [
  [/^\/whoami$/,                                  ['GET']],
  [/^\/songs$/,                                   ['GET', 'POST']],
  [/^\/songs\/\d+$/,                              ['GET', 'PUT', 'PATCH', 'DELETE']],
  [/^\/songs\/\d+\/arrangements$/,                ['POST']],
  [/^\/songs\/\d+\/arrangements\/\d+$/,           ['PATCH']],
  [/^\/events$/,                                  ['GET']],
  [/^\/events\/\d+\/agenda$/,                     ['GET', 'PUT']],
  [/^\/events\/\d+\/agenda\/songs$/,              ['GET']],
  [/^\/events\/\d+\/agenda\/items$/,              ['POST']],
  [/^\/event\/masterdata$/,                       ['GET']],
]

export type TargetResult = { url: string } | { status: number; error: string }

/**
 * Validate the requested ChurchTools instance, route and method, and build the
 * upstream URL. Pure function — exported for tests.
 *
 * @param baseUrl  value of the X-CT-Base-URL header, e.g. https://myparish.church.tools
 * @param path     request path with the /ct-api prefix already removed
 * @param query    raw query string without the leading "?"
 */
export function resolveTarget(baseUrl: string, path: string, method: string, query: string): TargetResult {
  let base: URL
  try { base = new URL(baseUrl.trim()) }
  catch { return { status: 400, error: 'Invalid X-CT-Base-URL' } }

  if (base.protocol !== 'https:' || base.username || base.password || base.port
      || !base.hostname.endsWith(CT_HOSTNAME_SUFFIX)) {
    return { status: 403, error: 'Target must be https://<name>.church.tools' }
  }

  // Routes are plain segments of letters and digits — rejecting anything else
  // also rules out dot segments ("..", "%2e%2e") that could leave /api.
  const route = ALLOWED_ROUTES.find(([pattern]) => pattern.test(path))
  if (!route) return { status: 404, error: 'Unsupported ChurchTools route' }
  if (!route[1].includes(method)) return { status: 405, error: 'Method not allowed' }

  const target = new URL(`/api${path}`, base.origin)
  target.search = query
  return { url: target.toString() }
}

/** The caller's Firebase uid, or null when the ID token is missing or invalid. */
async function signedInUid(idToken: string | undefined): Promise<string | null> {
  if (!idToken) return null
  try {
    return (await getAuth().verifyIdToken(idToken)).uid
  } catch {
    return null
  }
}

/**
 * Pick the fields worth logging from a ChurchTools error body. Never logs the
 * request or response payload itself, nor the Authorization header.
 */
export function ctErrorSummary(text: string): { ctMessageKey?: string; ctMessage?: string } {
  try {
    const body = JSON.parse(text) as Record<string, unknown>
    const str = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 200) : undefined)
    return { ctMessageKey: str(body.messageKey), ctMessage: str(body.message) }
  } catch {
    return { ctMessage: `non-JSON response: ${text.slice(0, 80)}` }
  }
}

function hostOf(baseUrl: string | undefined): string | undefined {
  try { return baseUrl ? new URL(baseUrl.trim()).hostname : undefined } catch { return baseUrl }
}

export const ctProxy = functions
  .region('europe-west1')
  .runWith({ timeoutSeconds: 30, maxInstances: 10 })
  // cors: false is explicit because firebase-functions ≥ 7.4 otherwise adds a
  // permissive CORS wrapper whenever the emulator's enableCors debug flag is set.
  .https.onRequest({ cors: false }, async (req, res) => {
    // Strip the /ct-api prefix the Hosting rewrite preserves
    const path = req.path.replace(/^\/ct-api/, '') || '/'
    const baseUrl = req.get('x-ct-base-url')
    // One structured line per rejected or failed request (Logs Explorer:
    // jsonPayload.message="ctProxy"), so a user's "login does nothing" can be
    // traced to its cause. No tokens, no payloads.
    const started = Date.now()
    const log = (severity: 'info' | 'warn', fields: Record<string, unknown>) =>
      functions.logger[severity]('ctProxy', {
        method: req.method, path, host: hostOf(baseUrl), ms: Date.now() - started, ...fields,
      })

    const uid = await signedInUid(req.get('x-firebase-id-token'))
    if (!uid) {
      log('warn', { status: 401, rejected: 'sign-in' })
      res.status(401).json({ error: 'Sign in required' }); return
    }
    if (!(await appCheckAllows('ctProxy', req.get('x-firebase-appcheck'), { uid }))) {
      log('warn', { uid, status: 401, rejected: 'app-check' })
      res.status(401).json({ error: 'App verification failed' }); return
    }

    if (!baseUrl) {
      log('warn', { uid, status: 400, rejected: 'missing base URL' })
      res.status(400).json({ error: 'Missing X-CT-Base-URL header' }); return
    }

    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : ''
    const target = resolveTarget(baseUrl, path, req.method, query)
    if ('error' in target) {
      log('warn', { uid, status: target.status, rejected: target.error })
      res.status(target.status).json({ error: target.error }); return
    }

    try {
      const ctRes = await fetch(target.url, {
        method: req.method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': req.get('authorization') || '',
        },
        body: ['POST', 'PUT', 'PATCH'].includes(req.method)
          ? JSON.stringify(req.body)
          : undefined,
        redirect: 'error',
      })
      const text = await ctRes.text()
      if (ctRes.ok) log('info', { uid, status: ctRes.status })
      else log('warn', { uid, status: ctRes.status, upstream: 'churchtools', ...ctErrorSummary(text) })
      res.status(ctRes.status).set('Content-Type', 'application/json').send(text)
    } catch (err) {
      // e.g. DNS failure, or a redirect (unknown *.church.tools names redirect to find.church.tools)
      log('warn', { uid, status: 502, upstream: 'unreachable', err: String(err) })
      res.status(502).json({ error: 'ChurchTools is not reachable' })
    }
  })
