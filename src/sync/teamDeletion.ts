/**
 * Deleting a team entirely.
 *
 * The owner's app asks the deleteTeam Cloud Function to delete the team in the
 * cloud; it leaves a `team` entry in every member's personal deletion log
 * (/users/{uid}/deletions). Each device of each member then removes the team's
 * content here — at once on the owner's device, at the next sync elsewhere.
 *
 * Songs that someone copied to a personal book are songs of their own and stay.
 * So do private notes: they belong to the person who wrote them.
 */

import { collection, getDocs, query, where, writeBatch, type DocumentReference } from 'firebase/firestore'
import { firestore, firebaseConfigured } from '@/firebase'
import { db } from '@/db'
import { logDiag } from '@/utils/diagLog'
import { deleteTeamInCloud } from './teamInvites'

/** Delete a team the user owns, for everyone. Throws if the cloud copy could not be deleted. */
export async function deleteTeamEverywhere(teamId: string, userId: string): Promise<void> {
  if (firebaseConfigured) {
    try {
      await deleteTeamInCloud(teamId)
    } catch (err) {
      logDiag('sync', 'error', `Deleting team ${teamId} failed`, err)
      // The team is only on this device (created offline), or an earlier
      // attempt did finish: nothing left in the cloud. Checked by reason, not
      // by code — a function that isn't deployed is "not-found" as well.
      if ((err as { details?: { reason?: string } }).details?.reason !== 'no-such-team') throw err
    }
  }
  // The team is gone. Should cleaning up fail now, the next sync does it.
  await purgeTeam(teamId, userId).catch(err =>
    logDiag('sync', 'warn', `Could not clean up deleted team ${teamId} yet — the next sync will`, err))
}

/** Remove teams deleted by their owner from this device. Runs at the start of every sync. */
export async function applyTeamDeletions(userId: string): Promise<void> {
  const log = await getDocs(query(collection(firestore!, 'users', userId, 'deletions'), where('entityType', '==', 'team')))
  for (const entry of log.docs) await purgeTeam(entry.data().entityId as string, userId)
}

/** Remove a team's content from this device and from the user's own cloud space. */
async function purgeTeam(teamId: string, userId: string): Promise<void> {
  const bookIds = new Set(await db.books.where('sharedTeamId').equals(teamId).primaryKeys() as string[])
  // Cloud first: should it fail, the local books still tell what to look for next time
  if (firestore) await purgePersonalCloudCopies(teamId, userId, bookIds)

  const tables = [db.teams, db.books, db.songs, db.songVersions, db.annotations, db.setlists, db.setlistItems, db.syncStates]
  await db.transaction('rw', tables, async () => {
    const songIds = await db.songs.where('bookId').anyOf([...bookIds]).primaryKeys() as string[]
    const setlistIds = await db.setlists.where('sharedTeamId').equals(teamId).primaryKeys() as string[]
    if (await db.teams.get(teamId) || bookIds.size || setlistIds.length) {
      logDiag('sync', 'info', `Team ${teamId} was deleted — removing ${songIds.length} songs, ${setlistIds.length} setlists`)
    }
    await db.songVersions.where('songId').anyOf(songIds).delete()
    await db.annotations.where('songId').anyOf(songIds).delete()
    await db.songs.bulkDelete(songIds)
    await db.setlistItems.where('setlistId').anyOf(setlistIds).delete()
    await db.setlists.bulkDelete(setlistIds)
    await db.books.bulkDelete([...bookIds])
    await db.syncStates.bulkDelete([
      ...songIds.map(id => `song:${id}`),
      ...setlistIds.map(id => `setlist:${id}`),
      ...[...bookIds].map(id => `book:${id}`),
    ])
    await db.teams.delete(teamId)
  })
}

/**
 * Editing a team song or book also stores a copy in the editor's personal
 * space, which every sync downloads again. Adds the book ids found to `bookIds`.
 */
async function purgePersonalCloudCopies(teamId: string, userId: string, bookIds: Set<string>): Promise<void> {
  const find = async (coll: string, field: string, values: string[]): Promise<DocumentReference[]> => {
    const refs: DocumentReference[] = []
    for (let i = 0; i < values.length; i += 30) {  // Firestore: at most 30 values per "in"
      const snap = await getDocs(query(
        collection(firestore!, 'users', userId, coll), where(field, 'in', values.slice(i, i + 30))))
      refs.push(...snap.docs.map(d => d.ref))
    }
    return refs
  }
  const books = await find('books', 'sharedTeamId', [teamId])
  books.forEach(b => bookIds.add(b.id))
  const setlists = await find('setlists', 'sharedTeamId', [teamId])
  const refs = [
    ...await find('songs', 'bookId', [...bookIds]),
    ...await find('setlistItems', 'setlistId', setlists.map(s => s.id)),
    ...setlists,
    ...books,  // last: an interrupted run finds the songs again through them
  ]
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(firestore!)
    refs.slice(i, i + 400).forEach(ref => batch.delete(ref))
    await batch.commit()
  }
}
