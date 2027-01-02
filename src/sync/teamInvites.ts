/**
 * Client wrappers for the team Cloud Functions (functions/src/teams.ts).
 * Accepting or declining an invite changes team membership, which the
 * Firestore rules only allow the team owner to do directly — so these flows
 * go through server-side functions that verify the invite first.
 */

import { callFunction } from '@/firebase/callable'
import type { Team } from '@/types'

export interface InvitePreview {
  teamName: string
  description: string
  ownerDisplayName: string
  memberCount: number
  role: 'contributor' | 'reader' | null
  alreadyMember: boolean
}

export interface PendingInvite {
  teamId: string
  teamName: string
  ownerDisplayName: string
  role: 'contributor' | 'reader'
}

export function previewInvite(teamId: string, token?: string): Promise<InvitePreview> {
  return callFunction('previewInvite', { teamId, token: token || undefined })
}

/** Joins the team; returns the updated team document for the local database. */
export function acceptInvite(teamId: string, token?: string): Promise<Team> {
  return callFunction('acceptInvite', { teamId, token: token || undefined })
}

export function declineInvite(teamId: string): Promise<{ ok: boolean }> {
  return callFunction('declineInvite', { teamId })
}

export function listMyInvites(): Promise<PendingInvite[]> {
  return callFunction('listMyInvites', {})
}

/** Delete the caller's own team in the cloud, for everyone. Use deleteTeamEverywhere() (teamDeletion.ts). */
export function deleteTeamInCloud(teamId: string): Promise<{ ok: boolean }> {
  return callFunction('deleteTeam', { teamId }, 300_000)
}
