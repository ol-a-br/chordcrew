/**
 * Team invite Cloud Functions.
 *
 * Firestore rules only let a team's owner write the team document, so every
 * membership change a non-owner makes — accepting or declining an invite —
 * runs here with the Admin SDK after the invite has been verified server-side.
 *
 *   previewInvite  { teamId, token? } → team name/owner/role for the join page
 *   acceptInvite   { teamId, token? } → adds the caller as a member
 *   declineInvite  { teamId }         → removes the caller's email invite
 *   listMyInvites  {}                 → pending email invites for the caller
 *
 * Link invites carry a random token, of which the team document (readable by
 * every member) stores only the SHA-256; email invites match the caller's
 * verified Google account email.
 */

import { createHash } from 'crypto'
import * as functions from 'firebase-functions/v1'
import { getFirestore } from 'firebase-admin/firestore'
import { ENFORCE_APP_CHECK, logAppCheck } from './appCheck'

type Role = 'owner' | 'contributor' | 'reader'

interface TeamMember { userId: string; email: string; displayName: string; role: Role }
interface TeamInvite { email: string; role: 'contributor' | 'reader'; invitedAt: number; tokenHash?: string; token?: string /* legacy raw token */ }
interface Team {
  id: string
  name: string
  description?: string
  ownerId: string
  ownerEmail: string
  ownerDisplayName: string
  members: TeamMember[]
  invites: TeamInvite[]
  createdAt: number
  updatedAt: number
  memberIds?: string[]
  roles?: Record<string, Role>
  inviteEmails?: string[]
}

const { HttpsError } = functions.https

const callable = functions
  .region('europe-west1')
  .runWith({ timeoutSeconds: 30, maxInstances: 10, enforceAppCheck: ENFORCE_APP_CHECK })
  .https

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

const isLinkInvite = (i: TeamInvite) => !!(i.tokenHash || i.token)

/** Mirror of withHashedTokens() in src/utils/teamAccess.ts. */
function withHashedTokens(team: Team): Team {
  return {
    ...team,
    invites: (team.invites ?? []).map(({ token, ...invite }) =>
      token ? { ...invite, tokenHash: hashToken(token) } : invite),
  }
}

/** Mirror of withAccessFields() in src/utils/teamAccess.ts — keep both in sync. */
export function withAccessFields(team: Team): Team {
  const roles: Record<string, Role> = {}
  for (const m of team.members ?? []) {
    if (m.userId) roles[m.userId] = m.role
  }
  roles[team.ownerId] = 'owner'
  const inviteEmails = [...new Set(
    (team.invites ?? [])
      .filter(i => !isLinkInvite(i) && i.email)
      .map(i => i.email.trim().toLowerCase())
  )]
  return { ...team, memberIds: Object.keys(roles), roles, inviteEmails }
}

interface Caller { uid: string; email: string; displayName: string }

function requireCaller(context: functions.https.CallableContext): Caller {
  if (!context.auth) throw new HttpsError('unauthenticated', 'Sign in required.')
  const token = context.auth.token
  // Only a verified address may claim an email invite.
  const email = token.email_verified && typeof token.email === 'string' ? token.email.toLowerCase() : ''
  const displayName = typeof token.name === 'string' && token.name ? token.name : (email || 'Member')
  return { uid: context.auth.uid, email, displayName }
}

function stringArg(data: unknown, key: string, required: boolean): string {
  const value = (data as Record<string, unknown> | null)?.[key]
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpsError('invalid-argument', `Missing ${key}.`)
    return ''
  }
  if (typeof value !== 'string' || value.length > 200) {
    throw new HttpsError('invalid-argument', `Invalid ${key}.`)
  }
  return value
}

function isMember(team: Team, uid: string): boolean {
  return team.ownerId === uid || (team.members ?? []).some(m => m.userId === uid)
}

export function findInvite(team: Team, email: string, token: string): TeamInvite | undefined {
  const invites = team.invites ?? []
  if (token) {
    const hash = hashToken(token)
    return invites.find(i => i.tokenHash ? i.tokenHash === hash : i.token === token)
  }
  if (email) return invites.find(i => !isLinkInvite(i) && i.email.trim().toLowerCase() === email)
  return undefined
}

function teamRef(teamId: string) {
  return getFirestore().collection('teams').doc(teamId)
}

// Same response for "no such team" and "no valid invite", so the functions
// cannot be used to probe which team IDs exist.
const invalidInvite = () => new HttpsError('not-found', 'This invite is not valid.')

export const previewInvite = callable.onCall(async (data, context) => {
  logAppCheck('previewInvite', context.app ? 'verified' : 'missing')
  const teamId = stringArg(data, 'teamId', true)
  const token = stringArg(data, 'token', false)
  // Holding a link token is enough to see the team name before signing in.
  const caller = context.auth ? requireCaller(context) : null
  if (!caller && !token) throw new HttpsError('unauthenticated', 'Sign in required.')

  const snap = await teamRef(teamId).get()
  if (!snap.exists) throw invalidInvite()
  const team = snap.data() as Team

  const alreadyMember = caller ? isMember(team, caller.uid) : false
  const invite = findInvite(team, caller?.email ?? '', token)
  if (!invite && !alreadyMember) throw invalidInvite()

  return {
    teamName: team.name,
    description: team.description ?? '',
    ownerDisplayName: team.ownerDisplayName,
    memberCount: (team.members ?? []).length + 1,
    role: invite?.role ?? null,
    alreadyMember,
  }
})

export const acceptInvite = callable.onCall(async (data, context) => {
  logAppCheck('acceptInvite', context.app ? 'verified' : 'missing')
  const caller = requireCaller(context)
  const teamId = stringArg(data, 'teamId', true)
  const token = stringArg(data, 'token', false)

  return getFirestore().runTransaction(async tx => {
    const ref = teamRef(teamId)
    const snap = await tx.get(ref)
    if (!snap.exists) throw invalidInvite()
    // The client stores the result under team.id, so never trust the id inside
    // the (owner-written) document.
    const team = { ...snap.data(), id: teamId } as Team

    if (isMember(team, caller.uid)) return withAccessFields(withHashedTokens(team))

    const invite = findInvite(team, caller.email, token)
    if (!invite) throw invalidInvite()

    const updated = withAccessFields(withHashedTokens({
      ...team,
      members: [
        ...(team.members ?? []),
        { userId: caller.uid, email: caller.email, displayName: caller.displayName, role: invite.role },
      ],
      // Link invites are single-use; also drop any email invite for this user.
      invites: (team.invites ?? []).filter(i =>
        i !== invite && !(caller.email && !isLinkInvite(i) && i.email.trim().toLowerCase() === caller.email)
      ),
      updatedAt: Date.now(),
    }))
    tx.set(ref, updated)
    return updated
  })
})

export const declineInvite = callable.onCall(async (data, context) => {
  logAppCheck('declineInvite', context.app ? 'verified' : 'missing')
  const caller = requireCaller(context)
  const teamId = stringArg(data, 'teamId', true)
  if (!caller.email) return { ok: true }

  await getFirestore().runTransaction(async tx => {
    const ref = teamRef(teamId)
    const snap = await tx.get(ref)
    if (!snap.exists) return
    const team = snap.data() as Team
    const invites = (team.invites ?? []).filter(i =>
      isLinkInvite(i) || i.email.trim().toLowerCase() !== caller.email
    )
    if (invites.length === (team.invites ?? []).length) return
    tx.set(ref, withAccessFields(withHashedTokens({ ...team, invites, updatedAt: Date.now() })))
  })
  return { ok: true }
})

export const listMyInvites = callable.onCall(async (_data, context) => {
  logAppCheck('listMyInvites', context.app ? 'verified' : 'missing')
  const caller = requireCaller(context)
  if (!caller.email) return []

  const snap = await getFirestore()
    .collection('teams')
    .where('inviteEmails', 'array-contains', caller.email)
    .limit(20)
    .get()

  return snap.docs
    .map(d => ({ ...d.data(), id: d.id }) as Team)
    .filter(team => !isMember(team, caller.uid))
    .map(team => ({
      teamId: team.id,
      teamName: team.name,
      ownerDisplayName: team.ownerDisplayName,
      role: findInvite(team, caller.email, '')?.role ?? 'reader',
    }))
})
