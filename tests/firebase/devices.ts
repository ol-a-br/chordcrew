/**
 * Simulated devices for the sync tests. Each "device" is a fresh copy of the
 * app modules with its own in-memory IndexedDB (fake-indexeddb) and
 * localStorage, so two devices of one user — or two team members — sync
 * through the same Firestore emulator like real iPads do.
 */

import { vi } from 'vitest'
import { randomUUID } from 'crypto'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import type { TestUser } from './helpers'
import type { AppCheckResult } from '@/firebase/appCheckToken'
import type { Book, Setlist, SetlistItem, Song, Team } from '@/types'

class MemoryStorage {
  private map = new Map<string, string>()
  getItem(k: string) { return this.map.get(k) ?? null }
  setItem(k: string, v: string) { this.map.set(k, String(v)) }
  removeItem(k: string) { this.map.delete(k) }
  clear() { this.map.clear() }
  key(i: number) { return [...this.map.keys()][i] ?? null }
  get length() { return this.map.size }
}

type DeviceDb = typeof import('@/db')['db']

export interface Device {
  db: DeviceDb
  markPending: typeof import('@/db')['markPending']
  markDeleted: typeof import('@/db')['markDeleted']
  syncTeam: typeof import('@/sync/firestoreSync')['syncTeam']
  /** What the app does once the owner confirmed deleting a team */
  deleteTeam: (teamId: string) => Promise<void>
  /** Run the app's "Sync Now" on this device */
  sync: () => Promise<void>
}

let deviceCounter = 0

export interface DeviceOptions {
  /** Result of the app verification (the emulators have no App Check) */
  appCheck?: AppCheckResult
  /** Paths whose single reads the server refuses with "permission denied" at the moment */
  refuses?: (path: string) => boolean
  /** Runs before a whole collection is downloaded, e.g. to edit something while a sync is running */
  beforeDownload?: (path: string) => Promise<void>
}

/** A new device signed in as `user`: empty IndexedDB, own module instances. */
export async function device(user: TestUser, email: string, options: DeviceOptions = {}): Promise<Device> {
  const storage = new MemoryStorage()
  const activate = () => Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  activate()
  vi.resetModules()
  // dexie (node_modules) is not re-evaluated by resetModules: a Dexie instance
  // takes its IndexedDB from Dexie.dependencies when it is constructed, so
  // swap that in before this device's @/db creates its database.
  const { default: Dexie } = await import('dexie')
  Dexie.dependencies.indexedDB = new IDBFactory()
  Dexie.dependencies.IDBKeyRange = IDBKeyRange
  vi.doMock('@/firebase', () => ({ app: user.app, firestore: user.db, auth: null, appCheck: null, firebaseConfigured: true }))
  // Messages are not under test; the real module needs a DOM
  vi.doMock('@/i18n', () => ({ default: { t: (key: string, opts?: object) => `${key} ${JSON.stringify(opts ?? {})}` } }))
  vi.doMock('@/firebase/appCheckToken', () => ({ ensureAppCheck: async () => options.appCheck ?? { ok: true } }))
  vi.doMock('firebase/firestore', async () => {
    const real = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
    return {
      ...real,
      getDoc: (ref: Parameters<typeof real.getDoc>[0]) => options.refuses?.(ref.path)
        ? Promise.reject(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }))
        : real.getDoc(ref),
      getDocs: async (q: Parameters<typeof real.getDocs>[0]) => {
        if (q.type === 'collection') await options.beforeDownload?.((q as unknown as { path: string }).path)
        return real.getDocs(q)
      },
    }
  })
  const dbModule = await import('@/db')
  const syncModule = await import('@/sync/firestoreSync')
  const deletionModule = await import('@/sync/teamDeletion')
  const id = ++deviceCounter
  return {
    db: dbModule.db,
    markPending: dbModule.markPending,
    markDeleted: dbModule.markDeleted,
    syncTeam: syncModule.syncTeam,
    deleteTeam: teamId => deletionModule.deleteTeamEverywhere(teamId, user.uid),
    sync: async () => {
      activate()
      await syncModule.syncNow(user.uid, email).catch(err => {
        throw new Error(`sync on device ${id} failed: ${err instanceof Error ? err.message : err}`)
      })
    },
  }
}

let seq = 0
export const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++seq}`

export function setlist(owner: string, fields: Partial<Setlist> = {}): Setlist {
  const now = Date.now()
  return { id: uid('setlist'), name: 'Sunday', ownerId: owner, createdAt: now, updatedAt: now, ...fields }
}

export function item(setlistId: string, order: number, songId = uid('song')): SetlistItem {
  return { id: uid('item'), setlistId, order, type: 'song', songId, transposeOffset: 0 }
}

export function book(owner: string, fields: Partial<Book> = {}): Book {
  const now = Date.now()
  return {
    id: uid('book'), title: 'Book', author: '', ownerId: owner,
    readOnly: false, shareable: true, createdAt: now, updatedAt: now, ...fields,
  }
}

export function song(bookId: string, { title = 'Song', ...fields }: Partial<Song> = {}): Song {
  const now = Date.now()
  return {
    id: uid('song'), bookId, title, artist: '', tags: [], searchText: title, isFavorite: false, savedAt: now, updatedAt: now,
    transcription: {
      content: `{title: ${title}}\n{key: C}\n[C]La`, key: 'C', capo: 0, tempo: 0, timeSignature: '', duration: 0,
      chordNotation: 'standard', instrument: 'guitar', tuning: 'standard', format: 'chordpro',
    },
    ...fields,
  }
}

/** Create a team; `members` join the way real users do, through an invite. */
export async function createTeam(
  owner: Device, ownerUser: TestUser, members: TestUser[] = [], role: 'contributor' | 'reader' = 'contributor',
): Promise<Team> {
  const now = Date.now()
  let team: Team = {
    id: uid('team'), name: 'Worship', ownerId: ownerUser.uid, ownerEmail: 'owner@example.com',
    ownerDisplayName: 'Owner', members: [], invites: [], createdAt: now, updatedAt: now,
  }
  await owner.syncTeam(team)  // rules: a new team starts with only its owner
  for (const member of members) {
    const token = randomUUID()
    await owner.syncTeam({ ...team, invites: [{ email: '', role, invitedAt: now, token }] })
    team = await member.call<Team>('acceptInvite', { teamId: team.id, token })
  }
  await owner.db.teams.put(team)
  return team
}
