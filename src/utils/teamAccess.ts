import type { Team, TeamInvite, TeamMemberRole } from '@/types'

/** True for invites by link (as opposed to invites addressed to an email). */
export function isLinkInvite(invite: TeamInvite): boolean {
  return !!(invite.tokenHash || invite.token)
}

/** SHA-256 (hex) of an invite link token — what the team document stores. */
export async function hashInviteToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Replace raw link tokens written by older app versions with their hash. */
export async function withHashedTokens(team: Team): Promise<Team> {
  if (!team.invites.some(i => i.token)) return team
  const invites = await Promise.all(team.invites.map(async ({ token, ...invite }) =>
    token ? { ...invite, tokenHash: await hashInviteToken(token) } : invite
  ))
  return { ...team, invites }
}

/**
 * Recompute the access-control fields of a team document from its members,
 * invites and owner. Firestore rules read `memberIds` (who may read the team)
 * and `roles` (who may write team songs/setlists), and the invite Cloud
 * Functions query `inviteEmails` — so every write of a team document must go
 * through this function. Mirrored in functions/src/teams.ts; keep both in sync.
 */
export function withAccessFields(team: Team): Team {
  const roles: Record<string, TeamMemberRole> = {}
  for (const m of team.members) {
    if (m.userId) roles[m.userId] = m.role
  }
  roles[team.ownerId] = 'owner'

  const inviteEmails = [...new Set(
    team.invites
      .filter(i => !isLinkInvite(i) && i.email)
      .map(i => i.email.trim().toLowerCase())
  )]

  return { ...team, memberIds: Object.keys(roles), roles, inviteEmails }
}

/** True when the user may create, edit or delete a team's songs and setlists. */
export function canEditTeamContent(team: Team, userId: string): boolean {
  if (team.ownerId === userId) return true
  const role = team.members.find(m => m.userId === userId)?.role
  return role === 'owner' || role === 'contributor'
}
