/**
 * Firestore manual sync — last-write-wins based on updatedAt.
 *
 * Personal paths:
 *   /users/{uid}/books/{id}
 *   /users/{uid}/songs/{id}
 *   /users/{uid}/setlists/{id}
 *   /users/{uid}/setlistItems/{id}
 *
 * Team paths (shared across all members):
 *   /teams/{teamId}          — team document (members, invites)
 *   /teams/{teamId}/songs/{id}
 *   /teams/{teamId}/setlists/{id}
 *   /teams/{teamId}/setlistItems/{id}
 *
 * Rules:
 * - Upload: push every entity whose SyncState.status === 'pending'
 * - Download: fetch all remote docs, upsert locally if remote.updatedAt > local.updatedAt
 * - SetlistItems have no updatedAt — always upsert from remote
 * - After successful sync, mark SyncStates as 'clean'
 */

import {
  collection, doc, setDoc, getDocs, getDoc, deleteDoc,
  query, where, limit, type DocumentReference,
} from 'firebase/firestore'
import { firestore } from '@/firebase'
import { ensureAppCheck, type AppCheckResult } from '@/firebase/appCheckToken'
import { reportProblem } from '@/firebase/callable'
import { db, markPending } from '@/db'
import i18n from '@/i18n'
import { withAccessFields, withHashedTokens, canEditTeamContent } from '@/utils/teamAccess'
import { normalizeSong } from '@/utils/songMeta'
import { logDiag } from '@/utils/diagLog'
import { sameData } from '@/utils/sameData'
import { SyncSteps } from './syncSteps'
import { applyTeamDeletions } from './teamDeletion'
import type { Book, Song, Setlist, SetlistItem, Team, SongNote, SyncState } from '@/types'

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface TeamAccess {
  myTeamIds: Set<string>
  writableTeamIds: Set<string>
}

// Which teams this user belongs to (for team-scoped uploads). Firestore rules
// only let owners and contributors write team content, so readers' local
// copies of team songs/setlists are never pushed to the team space.
async function loadTeamAccess(userId: string): Promise<TeamAccess> {
  const allTeams = await db.teams.toArray()
  const myTeams = allTeams.filter(t => t.ownerId === userId || t.members.some(m => m.userId === userId))
  return {
    myTeamIds: new Set(myTeams.map(t => t.id)),
    writableTeamIds: new Set(myTeams.filter(t => canEditTeamContent(t, userId)).map(t => t.id)),
  }
}

/** Firestore base path a setlist lives under: its team space, or the user's own. */
function setlistBase(setlist: Setlist, userId: string, access: TeamAccess): string {
  return setlist.sharedTeamId && access.myTeamIds.has(setlist.sharedTeamId)
    ? `teams/${setlist.sharedTeamId}`
    : `users/${userId}`
}

/**
 * Name an entity for messages: `user` is localized ("Setlist „Sonntag“"),
 * `log` is the English form with the id for the diagnostics log.
 */
async function describeEntity(entityType: SyncState['entityType'], entityId: string): Promise<{ user: string; log: string }> {
  const name = entityType === 'setlist' ? (await db.setlists.get(entityId))?.name
    : entityType === 'song' ? (await db.songs.get(entityId))?.title
    : entityType === 'book' ? (await db.books.get(entityId))?.title
    : undefined
  return {
    user: i18n.t(`sync.entity.${entityType}`, { name: name ?? entityId }),
    log: `${entityType} “${name ?? '?'}” (${entityId})`,
  }
}

/** Error codes of the running sync, for the server log. Names and messages stay on the device. */
const failureCodes = new Set<string>()

function codeOf(err: unknown): string {
  const { code, name } = (err ?? {}) as { code?: unknown; name?: unknown }
  return String(code ?? name ?? 'unknown')
}

/** Describe a failure for the user, and remember its code for the server log. */
function reasonOf(err: unknown): string {
  failureCodes.add(codeOf(err))
  if (!(err instanceof Error)) return String(err)
  const code = (err as { code?: unknown }).code
  return code ? `${String(code)}: ${err.message}` : err.message
}

/**
 * Mark a sync state clean after its upload — unless the entity was edited
 * again while the upload ran (markPending bumped localVersion). Overwriting
 * that would drop the newer edit from the queue: it would never be uploaded.
 */
async function markClean(state: SyncState): Promise<void> {
  await db.transaction('rw', db.syncStates, async () => {
    const current = await db.syncStates.get(state.id)
    if (current && (current.status !== state.status || current.localVersion !== state.localVersion)) return
    await db.syncStates.put({ ...state, syncedVersion: state.localVersion, status: 'clean', updatedAt: Date.now() })
  })
}

// ─── Team isolation ───────────────────────────────────────────────────────────
// Personal content and every team's content share the same local tables, keyed
// by id — but what is stored in a team space is written by other people, and ids
// are not secret (share links, linkedSongIds, team readers). So a record from
// team T may only create content, or change what already belongs to T on this
// device. Without this, a member of any shared team could overwrite or delete
// your personal songs, or those of a team they can only read.
// Covered by tests/firebase/teamIsolation.test.ts.

/** Records of a team collection; drops any whose inner id doesn't match its document id. */
async function teamRecords<T extends { id: string }>(teamId: string, coll: string): Promise<T[]> {
  const snap = await getDocs(collection(firestore!, 'teams', teamId, coll))
  return snap.docs.filter(d => d.data().id === d.id).map(d => d.data() as T)
}

/** Book id → the team it belongs to on this device (null = personal). */
async function loadBookTeams(): Promise<Map<string, string | null>> {
  return new Map((await db.books.toArray()).map(b => [b.id, b.sharedTeamId ?? null]))
}

/**
 * True when a record is gone from the place its local copy belongs to
 * (`localTeam`, null = personal space), i.e. it was really moved elsewhere.
 * Only someone allowed to write there can do that, so unlike anything inside
 * the incoming record this can't be forged.
 */
async function hasLeft(coll: 'songs' | 'setlists', id: string, localTeam: string | null, userId: string): Promise<boolean> {
  const ref = doc(firestore!, localTeam ? `teams/${localTeam}` : `users/${userId}`, coll, id)
  const denied = (err: unknown) => codeOf(err) === 'permission-denied'
  try {
    return !(await getDoc(ref)).exists()
  } catch (err) {
    // Your own space is never off limits, so there a denial proves nothing
    if (!localTeam || !denied(err)) return false
    // Denied: either the user left that team and the local copy is a leftover,
    // or the server refuses this device altogether (App Check, sign-in). Only
    // believe the first if it accepts a read that is always allowed.
    try {
      await getDoc(doc(firestore!, 'users', userId))
    } catch {
      return false
    }
    return getDoc(ref).then(snap => !snap.exists(), denied)
  }
}

/** Drop slots that reuse the id of a slot in another local setlist. */
async function ownSlots(items: SetlistItem[]): Promise<SetlistItem[]> {
  const local = await db.setlistItems.bulkGet(items.map(i => i.id))
  return items.filter((item, i) => !local[i] || local[i]!.setlistId === item.setlistId)
}

/** Replace a setlist's local slots with the ones stored under `base`. */
async function pullSetlistItems(setlistId: string, base: string): Promise<void> {
  const snap = await getDocs(query(collection(firestore!, base, 'setlistItems'), where('setlistId', '==', setlistId)))
  const remote = await ownSlots(snap.docs.filter(d => d.data().id === d.id).map(d => d.data() as SetlistItem))
  await db.transaction('rw', db.setlistItems, async () => {
    await db.setlistItems.where('setlistId').equals(setlistId).delete()
    if (remote.length > 0) await db.setlistItems.bulkPut(remote)
  })
}

/**
 * A setlist moved between "my setlists" and a team (or between teams) used to
 * leave its old copy behind: other members of the old team kept seeing it,
 * and a stale personal copy overwrote the moved one on every download. After
 * uploading a setlist to `targetBase`, remove copies under the user's other
 * writable bases. In a team space a deletion-log entry dated just before the
 * move lets members drop their copy, while the moved (newer) copy survives.
 */
async function removeStaleSetlistCopies(
  setlist: Setlist, targetBase: string, userId: string, access: TeamAccess,
): Promise<void> {
  const bases = [`users/${userId}`, ...[...access.writableTeamIds].map(id => `teams/${id}`)]
  for (const base of bases) {
    if (base === targetBase) continue
    const ref = doc(firestore!, base, 'setlists', setlist.id)
    if (!(await getDoc(ref)).exists()) continue
    const items = await getDocs(query(collection(firestore!, base, 'setlistItems'), where('setlistId', '==', setlist.id)))
    await Promise.all(items.docs.map(d => deleteDoc(d.ref)))
    await deleteDoc(ref)
    if (base.startsWith('teams/')) {
      await setDoc(doc(firestore!, base, 'deletions', setlist.id),
        { entityId: setlist.id, entityType: 'setlist', deletedAt: setlist.updatedAt - 1 })
    }
    logDiag('sync', 'info', `Removed old copy of moved setlist ${setlist.id} from ${base}`)
  }
}

/**
 * Safety net for setlists that never entered the sync queue (a write path
 * that forgot markPending — e.g. the old "Duplicate" button). Such a setlist
 * exists only on this device and no other device ever sees it. Runs every
 * sync; a setlist without a sync state is queued if the cloud doesn't have it,
 * otherwise just marked clean (team setlists downloaded from other members).
 */
async function queueUnsyncedSetlists(userId: string, access: TeamAccess): Promise<void> {
  const setlists = await db.setlists.toArray()
  const states = await db.syncStates.bulkGet(setlists.map(s => `setlist:${s.id}`))
  for (let i = 0; i < setlists.length; i++) {
    if (states[i]) continue
    const setlist = setlists[i]
    // Team setlists only for teams this user may write — never for a team they
    // only read or have left (that would copy it into their personal space)
    if (setlist.sharedTeamId && !access.writableTeamIds.has(setlist.sharedTeamId)) continue
    const base = setlistBase(setlist, userId, access)
    if ((await getDoc(doc(firestore!, base, 'setlists', setlist.id))).exists()) {
      await db.syncStates.put({
        id: `setlist:${setlist.id}`, entityType: 'setlist', entityId: setlist.id,
        localVersion: 1, syncedVersion: 1, status: 'clean', updatedAt: Date.now(),
      })
    } else {
      await markPending('setlist', setlist.id)
      logDiag('sync', 'warn', `Setlist “${setlist.name}” (${setlist.id}) was never uploaded — queued for upload`)
    }
  }
}

// ─── Upload ───────────────────────────────────────────────────────────────────

/** Upload every queued change. Returns one message per entity that failed; never throws. */
async function uploadPending(userId: string, access: TeamAccess): Promise<string[]> {
  const pending = await db.syncStates.where('status').anyOf('pending', 'deleted').toArray()
  if (pending.length === 0) return []

  const failures: string[] = []
  const { myTeamIds, writableTeamIds } = access

  for (const state of pending) {
    const { entityType, entityId } = state
    try {
      // Handle deletion tombstones: delete from every listed Firestore path, write
      // deletion records so other devices can learn about the deletion, then clean up.
      if (state.status === 'deleted') {
        const deletedAt = Date.now()
        for (const path of state.deleteFromPaths ?? []) {
          await deleteDoc(doc(firestore!, path)).catch(() => {})
        }
        // Write deletion log entries so other devices remove the song on their next sync.
        // Personal log entry (readable by all devices of this user)
        await setDoc(
          doc(firestore!, 'users', userId, 'deletions', entityId),
          { entityId, entityType, deletedAt },
        ).catch(() => {})
        // Team log entry (readable by all team members) — extract teamId from deleteFromPaths
        const teamPath = (state.deleteFromPaths ?? []).find(p => p.startsWith('teams/'))
        if (teamPath) {
          const teamId = teamPath.split('/')[1]
          await setDoc(
            doc(firestore!, 'teams', teamId, 'deletions', entityId),
            { entityId, entityType, deletedAt },
          ).catch(() => {})
        }
        await db.syncStates.delete(state.id)
        continue
      }

      if (entityType === 'song') {
        const entity = await db.songs.get(entityId)
        if (entity) {
          const remoteRef = doc(firestore!, 'users', userId, 'songs', entityId)
          const remoteSnap = await getDoc(remoteRef)
          const remote = remoteSnap.exists() ? (remoteSnap.data() as Song) : null

          if (remote && remote.updatedAt > entity.updatedAt) {
            // Remote is newer — pull it down instead of overwriting it with stale local data.
            // Preserve accessedAt (a device-local field that doesn't affect content).
            await db.songs.put(stripUndefined(normalizeSong({ ...remote, accessedAt: entity.accessedAt ?? remote.accessedAt })))
          } else {
            // Local is newer (or no remote exists) — upload
            await setDoc(remoteRef, stripUndefined(entity))
            if (entity.bookId) {
              const book = await db.books.get(entity.bookId)
              if (book?.sharedTeamId && writableTeamIds.has(book.sharedTeamId)) {
                await setDoc(doc(firestore!, 'teams', book.sharedTeamId, 'songs', entityId), stripUndefined(entity))
              }
            }
          }
        }
      } else if (entityType === 'book') {
        const entity = await db.books.get(entityId)
        if (entity) {
          const remoteRef = doc(firestore!, 'users', userId, 'books', entityId)
          const remoteSnap = await getDoc(remoteRef)
          const remote = remoteSnap.exists() ? (remoteSnap.data() as Book) : null

          if (remote && remote.updatedAt > entity.updatedAt) {
            await db.books.put(remote)
          } else {
            await setDoc(remoteRef, stripUndefined(entity))
            if (entity.sharedTeamId && writableTeamIds.has(entity.sharedTeamId)) {
              await setDoc(doc(firestore!, 'teams', entity.sharedTeamId, 'books', entityId), stripUndefined(entity))
            }
          }
        }
      } else if (entityType === 'setlist') {
        const entity = await db.setlists.get(entityId)
        const readOnlyTeamSetlist = !!(entity?.sharedTeamId && myTeamIds.has(entity.sharedTeamId)
          && !writableTeamIds.has(entity.sharedTeamId))
        if (entity && !readOnlyTeamSetlist) {
          const isTeam = !!(entity.sharedTeamId && myTeamIds.has(entity.sharedTeamId))
          const remoteRef = isTeam
            ? doc(firestore!, 'teams', entity.sharedTeamId!, 'setlists', entityId)
            : doc(firestore!, 'users', userId, 'setlists', entityId)
          const remoteSnap = await getDoc(remoteRef)
          const remote = remoteSnap.exists() ? (remoteSnap.data() as Setlist) : null

          const itemsBase = isTeam ? `teams/${entity.sharedTeamId}` : `users/${userId}`

          if (remote && remote.updatedAt > entity.updatedAt) {
            // Remote setlist is newer — take it, slots included. The download
            // pass would skip the slots: afterwards local and remote have the
            // same updatedAt, so the team download sees nothing new.
            await db.setlists.put(stripUndefined({
              ...remote,
              // Never let a team record name another setlist or space (team isolation)
              ...(isTeam ? { id: entityId, sharedTeamId: entity.sharedTeamId } : {}),
              accessedAt: entity.accessedAt ?? remote.accessedAt,
            }))
            await pullSetlistItems(entityId, itemsBase)
            logDiag('sync', 'info', `Setlist ${entityId} was changed on another device — kept the newer cloud version`)
          } else {
            await setDoc(remoteRef, stripUndefined(entity))
            const localItems = await db.setlistItems.where('setlistId').equals(entityId).toArray()
            const localItemIds = new Set(localItems.map(i => i.id))
            // Delete remote items that no longer exist locally (captures user deletions)
            const remoteItemsSnap = await getDocs(
              query(collection(firestore!, itemsBase, 'setlistItems'), where('setlistId', '==', entityId))
            )
            await Promise.all(
              remoteItemsSnap.docs
                .filter(d => !localItemIds.has(d.id))
                .map(d => deleteDoc(d.ref))
            )
            await Promise.all(localItems.map(item =>
              setDoc(doc(firestore!, itemsBase, 'setlistItems', item.id), stripUndefined(item))
            ))
            await removeStaleSetlistCopies(entity, itemsBase, userId, access)
          }
        }
      }

      await markClean(state)
    } catch (err) {
      const what = await describeEntity(entityType, entityId)
      logDiag('sync', 'error', `Upload failed: ${what.log}`, err)
      failures.push(i18n.t('sync.uploadFailed', { what: what.user, reason: reasonOf(err) }))
    }
  }
  return failures
}

// ─── Download ─────────────────────────────────────────────────────────────────

// Downloads are compared and saved in bulk, and only what changed is written:
// every single write makes the open pages reload their lists. With one write
// per record, a sync without changes took 30 times as long in WebKit while the
// setlist page was open. Each save is one transaction that checks the sync
// states itself, so an edit made while the download ran is never overwritten.
// (No network calls inside: IndexedDB would close the transaction.)

/** Changed or deleted on this device and not uploaded yet: a download must not touch it. */
const isQueued = (state: SyncState | undefined) => state?.status === 'pending' || state?.status === 'deleted'

/**
 * Save downloaded setlists together with their slots, honouring slots that were
 * removed elsewhere. A setlist with a local change that isn't uploaded yet is
 * skipped with its slots. `items` may contain slots of other setlists.
 */
async function storeSetlists(setlists: Setlist[], items: SetlistItem[]): Promise<void> {
  if (setlists.length === 0) return
  await db.transaction('rw', db.setlists, db.setlistItems, db.syncStates, async () => {
    const local = await db.setlists.bulkGet(setlists.map(s => s.id))
    const states = await db.syncStates.bulkGet(setlists.map(s => `setlist:${s.id}`))
    const stored = new Set(setlists.filter((_, i) => !isQueued(states[i])).map(s => s.id))

    await db.setlists.bulkPut(setlists
      // accessedAt ("recently opened") belongs to this device
      .map((s, i) => local[i]?.accessedAt ? { ...s, accessedAt: local[i]!.accessedAt } : s)
      .filter((s, i) => stored.has(s.id) && !sameData(s, local[i])))
    // Marks them as known to the cloud, see queueUnsyncedSetlists
    await db.syncStates.bulkPut(setlists
      .filter((s, i) => stored.has(s.id) && states[i]?.status !== 'clean')
      .map(s => ({
        id: `setlist:${s.id}`, entityType: 'setlist' as const, entityId: s.id,
        localVersion: 1, syncedVersion: 1, status: 'clean' as const, updatedAt: Date.now(),
      })))

    const remoteItems = items.filter(i => stored.has(i.setlistId))
    const remoteIds = new Set(remoteItems.map(i => i.id))
    const localItems = new Map((await db.setlistItems.toArray()).map(i => [i.id, i]))
    await db.setlistItems.bulkDelete([...localItems.values()]
      .filter(i => stored.has(i.setlistId) && !remoteIds.has(i.id)).map(i => i.id))
    await db.setlistItems.bulkPut(remoteItems.filter(i => !sameData(i, localItems.get(i.id))))
  })
}

const DELETION_LOG_TTL = 90 * 24 * 60 * 60 * 1000  // 90 days

// Read a deletion log collection, apply removals locally, prune expired records.
// A deletion is skipped if the local copy has a pending edit or was updated after
// the deletion timestamp (concurrent edit on this device wins).
// With `teamId` (a team's log) only content of that team is removed — see "Team isolation".
// Returns entityId → deletedAt for every logged deletion.
async function applyDeletionLog(collectionPath: string, teamId?: string): Promise<Map<string, number>> {
  const deleted = new Map<string, number>()
  if (!firestore) return deleted
  const snaps = await getDocs(collection(firestore, collectionPath)).catch(() => null)
  if (!snaps) return deleted
  // Looked up before anything is removed: a book and its songs are often deleted together
  const bookTeams = teamId ? await loadBookTeams() : null
  const loggedBooks = new Set(snaps.docs.map(d => d.data()).filter(d => d.entityType === 'book').map(d => d.entityId as string))
  const songIsForeign = (song: Song | undefined) => {
    if (!bookTeams) return false
    if (!song) return true
    const team = bookTeams.get(song.bookId)
    return team === undefined ? !loggedBooks.has(song.bookId) : team !== teamId
  }
  const entries = snaps.docs.map(snap => ({
    ref: snap.ref, ...snap.data() as { entityId: string; entityType: string; deletedAt: number },
  }))
  const idsOf = (type: string) => entries.filter(e => e.entityType === type).map(e => e.entityId)
  const expired: DocumentReference[] = []

  await db.transaction('rw', db.books, db.songs, db.setlists, db.setlistItems, db.syncStates, async () => {
    const byId = <T extends { id: string }>(rows: (T | undefined)[]) =>
      new Map(rows.flatMap(row => row ? [[row.id, row] as const] : []))
    const songs = byId(await db.songs.bulkGet(idsOf('song')))
    const books = byId(await db.books.bulkGet(idsOf('book')))
    const setlists = byId(await db.setlists.bulkGet(idsOf('setlist')))
    const states = byId(await db.syncStates.bulkGet(entries.map(e => `${e.entityType}:${e.entityId}`)))
    const remove = { song: [] as string[], book: [] as string[], setlist: [] as string[] }

    for (const { ref, entityId, entityType, deletedAt } of entries) {
      deleted.set(entityId, deletedAt)
      if (entityType === 'song' || entityType === 'book' || entityType === 'setlist') {
        if (states.get(`${entityType}:${entityId}`)?.status === 'pending') continue  // local unsaved edit wins
        const local = { song: songs, book: books, setlist: setlists }[entityType].get(entityId)
        const foreign = entityType === 'song' ? songIsForeign(songs.get(entityId))
          : !!teamId && (entityType === 'book' ? books : setlists).get(entityId)?.sharedTeamId !== teamId
        if (foreign) continue
        if (local && local.updatedAt > deletedAt) continue  // newer local version wins
        remove[entityType].push(entityId)
      }
      if (Date.now() - deletedAt > DELETION_LOG_TTL) expired.push(ref)
    }

    // Most entries were applied by an earlier sync: delete only what is still here
    await db.songs.bulkDelete(remove.song.filter(id => songs.has(id)))
    await db.books.bulkDelete(remove.book.filter(id => books.has(id)))
    await db.setlists.bulkDelete(remove.setlist.filter(id => setlists.has(id)))
    await db.setlistItems.bulkDelete(
      await db.setlistItems.where('setlistId').anyOf(remove.setlist).primaryKeys() as string[])
    await db.syncStates.bulkDelete(
      Object.entries(remove).flatMap(([type, ids]) => ids.map(id => `${type}:${id}`)).filter(id => states.has(id)))
  })

  await Promise.all(expired.map(ref => deleteDoc(ref).catch(() => {})))
  return deleted
}

async function downloadPersonal(userId: string, access: TeamAccess, steps: SyncSteps): Promise<Set<string>> {
  const load = async <T>(coll: string): Promise<T[]> => {
    await steps.begin('personal load')
    return (await getDocs(collection(firestore!, 'users', userId, coll))).docs.map(snap => snap.data() as T)
  }

  // Books — return discovered team IDs so downloadTeams can sync them even on
  // a fresh device where local Dexie has no teams yet.
  //
  // Books and setlists are taken from Firestore regardless of local updatedAt:
  // they're small, upload always runs before download in syncNow, and the
  // updatedAt guard caused stale local copies to survive indefinitely.
  // The only exception: skip if a 'pending' syncState exists (local unsaved changes).
  const discoveredTeamIds = new Set<string>()
  const remoteBooks = await load<Book>('books')
  await steps.begin('personal save')
  await db.transaction('rw', db.books, db.syncStates, async () => {
    const local = await db.books.bulkGet(remoteBooks.map(b => b.id))
    const states = await db.syncStates.bulkGet(remoteBooks.map(b => `book:${b.id}`))
    remoteBooks.forEach((b, i) => {
      if (b.sharedTeamId && states[i]?.status !== 'deleted') discoveredTeamIds.add(b.sharedTeamId)
    })
    await db.books.bulkPut(remoteBooks.filter((b, i) => !isQueued(states[i]) && !sameData(b, local[i])))
  })

  // Songs — skip if pending (uploadPending handles it) or deleted (tombstone, don't re-add)
  const remoteSongs = await load<Song>('songs')
  await steps.begin('personal save')
  await db.transaction('rw', db.songs, db.syncStates, async () => {
    const localSongs = await db.songs.bulkGet(remoteSongs.map(r => r.id))
    const songStates = await db.syncStates.bulkGet(remoteSongs.map(r => `song:${r.id}`))
    const songsToPut: Song[] = []
    remoteSongs.forEach((remote, i) => {
      const local = localSongs[i]
      if (isQueued(songStates[i])) return
      if (!local || remote.updatedAt > local.updatedAt) {
        // Preserve device-local accessedAt when pulling remote content
        songsToPut.push(stripUndefined(normalizeSong({ ...remote, accessedAt: local?.accessedAt ?? remote.accessedAt })))
      }
    })
    await db.songs.bulkPut(songsToPut)
    await db.syncStates.bulkPut(songsToPut.map(song => ({
      id: `song:${song.id}`, entityType: 'song' as const, entityId: song.id,
      localVersion: 1, syncedVersion: 1, status: 'clean' as const, updatedAt: Date.now(),
    })))
  })

  // Setlists — same always-download approach as books
  const remoteSetlists = await load<Setlist>('setlists')
  const remoteItems = await load<SetlistItem>('setlistItems')
  await steps.begin('personal save')
  // Old personal copy of a setlist since moved into a team (left behind by
  // app versions before removeStaleSetlistCopies): the team copy is newer.
  // Remove it — a new device would take it for the real one (see hasLeft).
  const localSetlists = await db.setlists.bulkGet(remoteSetlists.map(s => s.id))
  const moved = localSetlists.filter((local, i): local is Setlist =>
    !!local?.sharedTeamId && !remoteSetlists[i].sharedTeamId && local.updatedAt > remoteSetlists[i].updatedAt)
  const movedIds = new Set(moved.map(s => s.id))
  await storeSetlists(remoteSetlists.filter(s => !movedIds.has(s.id)), remoteItems)
  for (const local of moved) {
    await steps.begin('moved setlists')
    if ((await db.syncStates.get(`setlist:${local.id}`))?.status === 'deleted') continue
    const teamBase = `teams/${local.sharedTeamId}`
    try {
      if ((await getDoc(doc(firestore!, teamBase, 'setlists', local.id))).exists()) {
        await removeStaleSetlistCopies(local, teamBase, userId, access)
      }
    } catch (err) {
      logDiag('sync', 'info', `Could not clean up old copy of moved setlist ${local.id}`, err)
    }
  }

  // Notes — always download; they are user-private and small
  const remoteNotes = await load<SongNote>('notes')
  await steps.begin('personal save')
  await db.transaction('rw', db.songNotes, async () => {
    const local = await db.songNotes.bulkGet(remoteNotes.map(n => n.id))
    await db.songNotes.bulkPut(remoteNotes.filter((n, i) => !local[i] || n.updatedAt > local[i]!.updatedAt))
  })

  // Apply personal deletion log — propagate deletions made on other devices
  await steps.begin('personal deletions')
  await applyDeletionLog(`users/${userId}/deletions`)

  return discoveredTeamIds
}

/** Download every team the user belongs to. Returns one message per team that failed; never throws. */
async function downloadTeams(
  userId: string, userEmail: string, discoveredTeamIds: Set<string>, steps: SyncSteps,
): Promise<string[]> {
  await steps.begin('team load')
  // Merge local known teams + teams discovered from personal books during downloadPersonal.
  // On a fresh device, localTeams is empty — discoveredTeamIds bridges that gap.
  const localTeams = await db.teams.toArray()
  const localTeamIds = localTeams
    .filter(t => t.ownerId === userId || t.members.some(m => m.userId === userId || m.email === userEmail))
    .map(t => t.id)
  // Teams this user was added to on another device (e.g. accepted an invite
  // there). Firestore rules only return teams whose memberIds contain the uid.
  const memberTeamIds = await getDocs(
    query(collection(firestore!, 'teams'), where('memberIds', 'array-contains', userId))
  ).then(snap => snap.docs
    // Own teams first: if two teams claim the same id, the first one keeps it
    .sort((a, b) => Number(b.data().ownerId === userId) - Number(a.data().ownerId === userId))
    .map(d => d.id)
  ).catch(err => {
    logDiag('sync', 'warn', 'Could not list my teams', err)
    return [] as string[]
  })
  const confirmedMemberOf = new Set(memberTeamIds)

  const myTeamIds = [...new Set([...memberTeamIds, ...localTeamIds, ...discoveredTeamIds])]
  const failures: string[] = []

  for (const teamId of myTeamIds) {
    try {
      await downloadTeam(teamId, userId, steps)
    } catch (err) {
      const name = (await db.teams.get(teamId))?.name ?? teamId
      if (confirmedMemberOf.has(teamId)) {
        // A team the user really belongs to — its songs and setlists are now
        // missing or stale on this device. Say so instead of hiding it.
        logDiag('sync', 'error', `Team “${name}” (${teamId}) download failed`, err)
        failures.push(i18n.t('sync.teamFailed', { team: name, reason: reasonOf(err) }))
      } else {
        // A team the user was removed from (or that no longer exists) is
        // denied by the rules — expected, skip it.
        logDiag('sync', 'info', `Skipped team ${teamId} (not a member any more)`, err)
      }
    }
  }
  return failures
}

async function downloadTeam(teamId: string, userId: string, steps: SyncSteps): Promise<void> {
  const load = async <T extends { id: string }>(coll: string): Promise<T[]> => {
    await steps.begin('team load')
    return teamRecords<T>(teamId, coll)
  }

  await steps.begin('team load')
  const teamSnap = await getDoc(doc(firestore!, 'teams', teamId))
  if (!teamSnap.exists()) return

  let remoteTeam = { ...teamSnap.data(), id: teamId } as Team
  // Migration: teams created before the access-control fields existed are
  // readable only by their owner until the owner's next sync writes them.
  // Likewise raw invite link tokens from older app versions get hashed; the
  // new updatedAt makes members replace their local copy of the raw token.
  const hasRawTokens = remoteTeam.invites.some(i => i.token)
  if ((!remoteTeam.memberIds || hasRawTokens) && remoteTeam.ownerId === userId) {
    remoteTeam = withAccessFields(await withHashedTokens(remoteTeam))
    if (hasRawTokens) remoteTeam.updatedAt = Date.now()
    await setDoc(doc(firestore!, 'teams', teamId), stripUndefined(remoteTeam))
  }
  const localTeam = await db.teams.get(remoteTeam.id)
  if (!localTeam || remoteTeam.updatedAt > localTeam.updatedAt || !localTeam.memberIds) {
    await db.teams.put(remoteTeam)
  }

  // Apply the team deletion log first, so books/songs deleted by another member are
  // removed locally before the backfill below could push them back to the team space.
  await steps.begin('team deletions')
  const teamDeletions = await applyDeletionLog(`teams/${teamId}/deletions`, teamId)
  const isDeleted = (b: Book) => b.updatedAt <= (teamDeletions.get(b.id) ?? -1)
  const ignored: string[] = []  // records that belong to other content (team isolation)

  // Team books — members who didn't create a team book only get it from here;
  // without it their team songs have a dangling bookId and show as "(unassigned)".
  const remoteBooks = await load<Book>('books')
  const remoteBookIds = new Set(remoteBooks.map(b => b.id))
  await steps.begin('team save')
  await db.transaction('rw', db.books, db.syncStates, async () => {
    const local = await db.books.bulkGet(remoteBooks.map(b => b.id))
    const states = await db.syncStates.bulkGet(remoteBooks.map(b => `book:${b.id}`))
    await db.books.bulkPut(remoteBooks.filter((remote, i) => {
      if (isDeleted(remote) || isQueued(states[i])) return false
      if (local[i] && local[i]!.sharedTeamId !== teamId) { ignored.push(`book ${remote.id}`); return false }
      return !local[i] || remote.updatedAt > local[i]!.updatedAt
    }).map(remote => stripUndefined({ ...remote, sharedTeamId: teamId })))
  })
  // Copies re-uploaded after their deletion (by a device without this fix) — remove them
  if (canEditTeamContent(remoteTeam, userId)) {
    await Promise.all(remoteBooks.filter(isDeleted).map(b =>
      deleteDoc(doc(firestore!, 'teams', teamId, 'books', b.id)).catch(() => {})))
  }
  // Backfill: team books that only exist on an editor's device (never uploaded to
  // the team space) are pushed now, so other members get them on their next sync.
  if (canEditTeamContent(remoteTeam, userId)) {
    const localTeamBooks = await db.books.where('sharedTeamId').equals(teamId).toArray()
    for (const book of localTeamBooks) {
      if (remoteBookIds.has(book.id) || isDeleted(book)) continue
      const syncState = await db.syncStates.get(`book:${book.id}`)
      if (syncState?.status === 'deleted') continue
      await setDoc(doc(firestore!, 'teams', teamId, 'books', book.id), stripUndefined(book))
    }
  }

  // Team songs
  const remoteTeamSongs = await load<Song>('songs')
  await steps.begin('team save')
  const localTeamSongs = await db.songs.bulkGet(remoteTeamSongs.map(r => r.id))
  const teamSongStates = await db.syncStates.bulkGet(remoteTeamSongs.map(r => `song:${r.id}`))
  const locallyDeleted = (i: number) => teamSongStates[i]?.status === 'deleted'  // don't re-add

  // Fallback for team songs whose book is still missing (its editor hasn't synced
  // since the backfill above): a local-only placeholder so the songs appear under
  // the team. Never marked pending; updatedAt 0 so the real book replaces it.
  const teamSongBookIds = new Set(remoteTeamSongs.filter((r, i) => r.bookId && !locallyDeleted(i)).map(r => r.bookId))
  for (const bookId of teamSongBookIds) {
    if (teamDeletions.has(bookId) || await db.books.get(bookId)) continue
    const syncState = await db.syncStates.get(`book:${bookId}`)
    if (syncState?.status === 'deleted') continue
    await db.books.put({
      id: bookId, title: i18n.t('library.teamBookName', { team: remoteTeam.name }), author: '',
      ownerId: remoteTeam.ownerId, sharedTeamId: teamId,
      readOnly: false, shareable: true, createdAt: 0, updatedAt: 0,
    })
  }

  const bookTeams = await loadBookTeams()
  // May this team's version replace the local copy? A song belongs where its book does.
  const ownsLocalSong = async (local: Song) => {
    const localTeam = bookTeams.get(local.bookId)
    if (localTeam === teamId) return true
    if (localTeam === null) return false  // in a personal book; your own moves arrive with the personal download
    if (localTeam === undefined) {        // its book is gone from this device
      return teamDeletions.has(local.bookId) || hasLeft('songs', local.id, null, userId)
    }
    return hasLeft('songs', local.id, localTeam, userId)
  }
  const teamSongsToPut: Song[] = []
  await steps.begin('team check')
  for (let i = 0; i < remoteTeamSongs.length; i++) {
    if (locallyDeleted(i)) continue
    const remote = remoteTeamSongs[i]
    const local = localTeamSongs[i]
    if (local && remote.updatedAt <= local.updatedAt) continue
    const targetTeam = bookTeams.get(remote.bookId)
    if ((targetTeam !== undefined && targetTeam !== teamId) || (local && !(await ownsLocalSong(local)))) {
      ignored.push(`song ${remote.id}`)
      continue
    }
    teamSongsToPut.push(normalizeSong(remote))
  }
  await steps.begin('team save')
  await db.songs.bulkPut(teamSongsToPut)

  // Team setlists + items
  const remoteSetlists = await load<Setlist>('setlists')
  const remoteItems = await load<SetlistItem>('setlistItems')
  await steps.begin('team check')
  const localSetlists = await db.setlists.bulkGet(remoteSetlists.map(s => s.id))
  const setlistStates = await db.syncStates.bulkGet(remoteSetlists.map(s => `setlist:${s.id}`))
  const setlistsToStore: Setlist[] = []
  for (let i = 0; i < remoteSetlists.length; i++) {
    const remote = remoteSetlists[i]
    const local = localSetlists[i]
    if (remote.updatedAt <= (teamDeletions.get(remote.id) ?? -1)) continue  // deleted by a member
    if (isQueued(setlistStates[i])) continue
    if (local && !(remote.updatedAt > local.updatedAt)) continue
    const localTeam = local?.sharedTeamId ?? null
    if (local && localTeam !== teamId && !(await hasLeft('setlists', remote.id, localTeam, userId))) {
      ignored.push(`setlist ${remote.id}`)
      continue
    }
    setlistsToStore.push({ ...remote, sharedTeamId: teamId })
  }
  await steps.begin('team save')
  const storedIds = new Set(setlistsToStore.map(s => s.id))
  await storeSetlists(setlistsToStore, await ownSlots(remoteItems.filter(i => storedIds.has(i.setlistId))))

  if (ignored.length > 0) {
    logDiag('sync', 'warn',
      `Team “${remoteTeam.name}” (${teamId}): ignored ${ignored.length} record(s) that belong to other content on this device`,
      ignored.slice(0, 5).join(', '))
  }
}

/**
 * Fetch note indicators for a specific team song (for the editor badge).
 * Returns true if any team member has notes for this song.
 */
export async function fetchTeamNoteIndicator(teamId: string, songId: string): Promise<boolean> {
  if (!firestore) return false
  try {
    const snap = await getDoc(doc(firestore, 'teams', teamId, 'noteIndicators', songId))
    return snap.exists() && snap.data()?.hasNotes === true
  } catch { return false }
}

// ─── Repair: upload orphaned local entities ────────────────────────────────────
//
// Entities created by the importer before markPending calls were added have no
// SyncState entry → they were never uploaded to Firestore → invisible on other
// devices.  This repair runs once (guarded by localStorage) and uploads any
// book / song / setlist that lacks a SyncState.

// v2: uses getDoc to verify actual Firestore presence instead of trusting syncState history.
// This handles the case where v1 set its flag on a device before the source device had
// uploaded, leaving Firestore empty for personal books/setlists.
const REPAIR_FLAG = 'chordcrew-repair-v2'

async function repairOrphaned(userId: string): Promise<void> {
  if (localStorage.getItem(REPAIR_FLAG)) return   // already done on this device
  const fs = firestore
  if (!fs) return

  // Team content may only be written by owners/contributors (Firestore rules),
  // so only those teams are repaired; readers' team copies are left alone.
  const allBooks = await db.books.toArray()
  const allTeams = await db.teams.toArray()
  const myTeamIds = new Set(
    allTeams.filter(t => canEditTeamContent(t, userId)).map(t => t.id)
  )

  // One entity failing (e.g. rejected by the rules) must not stop the rest:
  // it is queued for the normal upload instead, which retries and reports it.
  const attempt = async (entityType: 'book' | 'song' | 'setlist', entityId: string, fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (err) {
      logDiag('sync', 'warn', `Repair upload failed for ${entityType} ${entityId} — queued for normal sync`, err)
      await markPending(entityType, entityId)
    }
  }

  // ── Books: upload any book not present in Firestore ──
  for (const book of allBooks) await attempt('book', book.id, async () => {
    const snap = await getDoc(doc(fs, 'users', userId, 'books', book.id))
    if (snap.exists()) return   // already in Firestore — nothing to do
    await setDoc(doc(fs, 'users', userId, 'books', book.id), stripUndefined(book))
    if (book.sharedTeamId && myTeamIds.has(book.sharedTeamId)) {
      await setDoc(doc(fs, 'teams', book.sharedTeamId, 'books', book.id), stripUndefined(book))
    }
    await db.syncStates.put({
      id: `book:${book.id}`, entityType: 'book', entityId: book.id,
      localVersion: 1, syncedVersion: 1, status: 'clean', updatedAt: Date.now(),
    })
  })

  // ── Songs: upload any song not present in Firestore ──
  const allSongs = await db.songs.toArray()
  const bookTeamMap = new Map(allBooks.filter(b => b.sharedTeamId).map(b => [b.id, b.sharedTeamId!]))
  for (const song of allSongs) await attempt('song', song.id, async () => {
    // Skip songs that have any syncState: they are already part of the sync system.
    // A missing Firestore doc for a synced song means it was intentionally deleted
    // from another device — re-uploading it would undo that deletion.
    const existingSyncState = await db.syncStates.get(`song:${song.id}`)
    if (existingSyncState) return
    const snap = await getDoc(doc(fs, 'users', userId, 'songs', song.id))
    if (snap.exists()) return
    await setDoc(doc(fs, 'users', userId, 'songs', song.id), stripUndefined(song))
    const teamId = bookTeamMap.get(song.bookId)
    if (teamId && myTeamIds.has(teamId)) {
      await setDoc(doc(fs, 'teams', teamId, 'songs', song.id), stripUndefined(song))
    }
    await db.syncStates.put({
      id: `song:${song.id}`, entityType: 'song', entityId: song.id,
      localVersion: 1, syncedVersion: 1, status: 'clean', updatedAt: Date.now(),
    })
  })

  // ── Setlists: upload any setlist not present in Firestore ──
  const allSetlists = await db.setlists.toArray()
  for (const setlist of allSetlists) await attempt('setlist', setlist.id, async () => {
    if (setlist.sharedTeamId && !myTeamIds.has(setlist.sharedTeamId)) return
    const target = setlist.sharedTeamId && myTeamIds.has(setlist.sharedTeamId)
      ? doc(fs, 'teams', setlist.sharedTeamId, 'setlists', setlist.id)
      : doc(fs, 'users', userId, 'setlists', setlist.id)
    const snap = await getDoc(target)
    if (snap.exists()) return
    await setDoc(target, stripUndefined(setlist))
    const items = await db.setlistItems.where('setlistId').equals(setlist.id).toArray()
    const itemsBase = setlist.sharedTeamId && myTeamIds.has(setlist.sharedTeamId)
      ? `teams/${setlist.sharedTeamId}`
      : `users/${userId}`
    await Promise.all(items.map(item =>
      setDoc(doc(fs, itemsBase, 'setlistItems', item.id), stripUndefined(item))
    ))
    await db.syncStates.put({
      id: `setlist:${setlist.id}`, entityType: 'setlist', entityId: setlist.id,
      localVersion: 1, syncedVersion: 1, status: 'clean', updatedAt: Date.now(),
    })
  })

  localStorage.setItem(REPAIR_FLAG, '1')
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Upload, then download. A failed upload no longer skips the download — the
 * entity stays pending (downloads never overwrite pending entities) and the
 * rest of the library still updates. Every problem is collected and thrown
 * together at the end, so the user sees that something didn't sync.
 */
export async function syncNow(userId: string, userEmail: string): Promise<void> {
  if (!firestore) throw new Error('Firestore not configured')
  const steps = new SyncSteps()
  const pendingBefore = await db.syncStates.where('status').anyOf('pending', 'deleted').count()
  logDiag('sync', 'info', `Sync started (${pendingBefore} queued, online=${navigator.onLine})`)
  failureCodes.clear()
  const failures: string[] = []
  try {
    // Before any upload: changes to a team that was deleted meanwhile have nowhere to go
    await steps.begin('deleted teams')
    await applyTeamDeletions(userId)
    await steps.begin('repair')
    // One-time repair; if it fails it runs again next sync — never block the sync on it
    await repairOrphaned(userId).catch(err => {
      logDiag('sync', 'error', 'One-time repair of never-uploaded data failed', err)
      failures.push(i18n.t('sync.repairFailed', { reason: reasonOf(err) }))
    })
    await steps.begin('queue check')
    const access = await loadTeamAccess(userId)
    await queueUnsyncedSetlists(userId, access)
    await steps.begin('upload')
    failures.push(...await uploadPending(userId, access))
    const discoveredTeamIds = await downloadPersonal(userId, access, steps)
    failures.push(...await downloadTeams(userId, userEmail, discoveredTeamIds, steps))
  } catch (err) {
    // Personal download or the setup steps failed — nothing more can be done
    logDiag('sync', 'info', 'Steps until the sync was aborted', steps.summary())
    logDiag('sync', 'error', `Sync aborted after ${steps.elapsed()} ms`, err)
    failureCodes.add(codeOf(err))
    reportSyncProblems(steps.appCheck)
    throw refusedByAppCheck(steps.appCheck) ?? err
  }

  const stillQueued = await db.syncStates.where('status').anyOf('pending', 'deleted').count()
  logDiag('sync', failures.length ? 'warn' : 'info',
    `Sync finished in ${steps.elapsed()} ms — ${failures.length} problem(s), ${stillQueued} still queued`, steps.summary())
  reportSyncProblems(steps.appCheck)
  const refused = refusedByAppCheck(steps.appCheck)
  if (refused) throw refused
  if (failures.length === 1) throw new Error(failures[0])
  if (failures.length > 1) throw new Error(i18n.t('sync.problems', { count: failures.length, first: failures[0] }))
}

function reportSyncProblems(appCheck: AppCheckResult): void {
  if (failureCodes.size) reportProblem('sync', [...failureCodes])
  else if (!appCheck.ok) reportProblem('appCheck', [appCheck.code])
}

/** "Permission denied" means nothing to a user whose device just can't pass App Check. */
function refusedByAppCheck(appCheck: AppCheckResult): Error | null {
  if (appCheck.ok || !['permission-denied', 'unauthenticated'].some(c => failureCodes.has(c))) return null
  return new Error(i18n.t('sync.appCheckFailed', { code: appCheck.code }))
}

/** Write a team document to Firestore (called after creating/updating a team). */
export async function syncTeam(team: Team): Promise<void> {
  if (!firestore) return
  const ref = doc(firestore, 'teams', team.id)
  const write = async (t: Team) => setDoc(ref, stripUndefined(withAccessFields(await withHashedTokens(t))))
  try {
    await write(team)
  } catch (err) {
    // The rules let nobody add members directly. If this device missed that a
    // member was removed elsewhere, its copy would bring them back: drop
    // everyone who is no longer in the cloud copy and try once more.
    const cloud = (err as { code?: unknown }).code === 'permission-denied'
      ? await getDoc(ref).then(snap => snap.data() as Team | undefined).catch(() => undefined)
      : undefined
    const members = team.members.filter(m => cloud?.memberIds?.includes(m.userId))
    if (!cloud?.memberIds || members.length === team.members.length) throw err
    const corrected = { ...team, members }
    await write(corrected)
    await db.teams.put(corrected)
  }
}

/**
 * Upload a single song note to Firestore (personal path) and optionally
 * write/remove a team note indicator so worship leaders know notes exist.
 */
export async function syncNote(
  note: SongNote,
  userId: string,
  teamId?: string
): Promise<void> {
  if (!firestore) return
  await setDoc(doc(firestore, 'users', userId, 'notes', note.id), stripUndefined(note))
  if (teamId) {
    // The indicator just marks that *someone* has a note; content never leaves personal space
    await setDoc(
      doc(firestore, 'teams', teamId, 'noteIndicators', note.songId),
      { songId: note.songId, hasNotes: true, updatedAt: Date.now() }
    )
  }
}

/**
 * Delete a note from Firestore. If no other team member has a note for this song,
 * also removes the team indicator (best-effort).
 */
export async function deleteNoteFromCloud(
  noteId: string,
  songId: string,
  userId: string,
  teamId?: string
): Promise<void> {
  if (!firestore) return
  try {
    await deleteDoc(doc(firestore, 'users', userId, 'notes', noteId))
    if (teamId) {
      // Remove indicator only if no other notes for this song exist in the team space.
      // We can't enumerate others' private notes, so we just delete it — if another
      // member still has a note, their next sync will re-create the indicator.
      await deleteDoc(doc(firestore, 'teams', teamId, 'noteIndicators', songId))
    }
  } catch { /* best-effort */ }
}

// ─── Delete helpers (best-effort, non-blocking) ────────────────────────────────

/**
 * Delete a song from Firestore (personal space + optional team space).
 * Called after `db.songs.delete` so the cloud copy is removed on next opportunity.
 * Failures are swallowed — the local delete already happened.
 */
export async function deleteSongFromCloud(
  songId: string,
  userId: string,
  teamId?: string
): Promise<void> {
  if (!firestore) return
  try {
    await deleteDoc(doc(firestore, 'users', userId, 'songs', songId))
    if (teamId) await deleteDoc(doc(firestore, 'teams', teamId, 'songs', songId))
  } catch { /* best-effort */ }
}

// ─── Cloud update check ────────────────────────────────────────────────────────

/**
 * Lightweight check: does Firestore have any personal entity (book/song/setlist)
 * with updatedAt > lastSync? Fetches at most 1 document per collection.
 * Returns true if an update is found.
 */
export async function checkForCloudUpdates(userId: string, lastSync: number): Promise<boolean> {
  if (!firestore) return false
  await ensureAppCheck()
  const colls = ['books', 'songs', 'setlists'] as const
  for (const coll of colls) {
    const q = query(
      collection(firestore, 'users', userId, coll),
      where('updatedAt', '>', lastSync),
      limit(1)
    )
    const snap = await getDocs(q)
    if (!snap.empty) return true
  }
  return false
}

// ─── Util ─────────────────────────────────────────────────────────────────────

function stripUndefined<T extends object>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T
}
