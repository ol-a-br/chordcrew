/**
 * Setlist sync between devices and team members — the app's real sync code
 * (src/sync/firestoreSync.ts) against the Firestore emulator and its rules.
 *
 * Each "device" is a fresh copy of the app modules with its own in-memory
 * IndexedDB (fake-indexeddb) and localStorage, so two devices of one user —
 * or two team members — sync through the same emulator like real iPads do.
 *
 *   npm run test:firebase
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { testUser, cleanupUsers, type TestUser } from './helpers'
import type { Setlist, SetlistItem, Team } from '@/types'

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

interface Device {
  db: DeviceDb
  markPending: typeof import('@/db')['markPending']
  syncTeam: typeof import('@/sync/firestoreSync')['syncTeam']
  /** Run the app's "Sync Now" on this device */
  sync: () => Promise<void>
}

let deviceCounter = 0

/** A new device signed in as `user`: empty IndexedDB, own module instances. */
async function device(user: TestUser, email: string): Promise<Device> {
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
  vi.doMock('@/firebase', () => ({ firestore: user.db, auth: null, appCheck: null, firebaseConfigured: true }))
  // Messages are not under test; the real module needs a DOM
  vi.doMock('@/i18n', () => ({ default: { t: (key: string, opts?: object) => `${key} ${JSON.stringify(opts ?? {})}` } }))
  const dbModule = await import('@/db')
  const syncModule = await import('@/sync/firestoreSync')
  const id = ++deviceCounter
  return {
    db: dbModule.db,
    markPending: dbModule.markPending,
    syncTeam: syncModule.syncTeam,
    sync: async () => {
      activate()
      await syncModule.syncNow(user.uid, email).catch(err => {
        throw new Error(`sync on device ${id} failed: ${err instanceof Error ? err.message : err}`)
      })
    },
  }
}

let seq = 0
const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++seq}`

function setlist(owner: string, fields: Partial<Setlist> = {}): Setlist {
  const now = Date.now()
  return { id: uid('setlist'), name: 'Sunday', ownerId: owner, createdAt: now, updatedAt: now, ...fields }
}

function item(setlistId: string, order: number, songId = uid('song')): SetlistItem {
  return { id: uid('item'), setlistId, order, type: 'song', songId, transposeOffset: 0 }
}

async function createTeam(owner: Device, ownerUser: TestUser, members: TestUser[] = []): Promise<Team> {
  const now = Date.now()
  const team: Team = {
    id: uid('team'), name: 'Worship', ownerId: ownerUser.uid, ownerEmail: 'owner@example.com',
    ownerDisplayName: 'Owner', members: [], invites: [], createdAt: now, updatedAt: now,
  }
  await owner.syncTeam(team)  // rules: a new team starts with only its owner
  if (members.length > 0) {
    team.members = members.map(m => ({ userId: m.uid, email: `${m.uid}@example.com`, displayName: m.uid, role: 'contributor' as const }))
    team.updatedAt = now + 1
    await owner.syncTeam(team)
  }
  await owner.db.teams.put(team)
  return team
}

let owner: TestUser
let member: TestUser

beforeAll(async () => {
  owner = await testUser(uid('owner'))
  member = await testUser(uid('member'))
})

afterAll(async () => {
  vi.doUnmock('@/firebase')
  vi.doUnmock('@/i18n')
  await cleanupUsers()
})

describe('setlist sync between devices', () => {
  it('devices do not share a local database (test harness)', async () => {
    const a = await device(owner, 'owner@example.com')
    const b = await device(owner, 'owner@example.com')
    const s = setlist(owner.uid)
    await a.db.setlists.add(s)
    expect(await b.db.setlists.get(s.id)).toBeUndefined()
  })

  it('a new setlist created on one device appears on the other', async () => {
    const laptop = await device(owner, 'owner@example.com')
    const ipad = await device(owner, 'owner@example.com')

    const s = setlist(owner.uid)
    await laptop.db.setlists.add(s)
    await laptop.db.setlistItems.bulkAdd([item(s.id, 0), item(s.id, 1)])
    await laptop.markPending('setlist', s.id)
    await laptop.sync()
    await ipad.sync()

    expect(await ipad.db.setlists.get(s.id)).toMatchObject({ name: 'Sunday' })
    expect(await ipad.db.setlistItems.where('setlistId').equals(s.id).count()).toBe(2)
  })

  it('a setlist that never entered the sync queue (old Duplicate button) is uploaded anyway', async () => {
    const laptop = await device(owner, 'owner@example.com')
    const ipad = await device(owner, 'owner@example.com')
    await laptop.sync()  // first sync done — the one-time repair pass can't help any more

    const copy = setlist(owner.uid, { name: 'Copy of Sunday' })
    await laptop.db.setlists.add(copy)               // no markPending — the bug
    await laptop.db.setlistItems.add(item(copy.id, 0))
    await laptop.sync()
    await ipad.sync()

    expect(await ipad.db.setlists.get(copy.id)).toMatchObject({ name: 'Copy of Sunday' })
    expect(await ipad.db.setlistItems.where('setlistId').equals(copy.id).count()).toBe(1)
    expect(await laptop.db.syncStates.get(`setlist:${copy.id}`)).toMatchObject({ status: 'clean' })
  })

  it('a new team setlist reaches another team member, and so do later edits', async () => {
    const ownerDevice = await device(owner, 'owner@example.com')
    const team = await createTeam(ownerDevice, owner, [member])
    const memberDevice = await device(member, `${member.uid}@example.com`)
    await memberDevice.sync()  // discovers the team

    const s = setlist(owner.uid, { sharedTeamId: team.id })
    await ownerDevice.db.setlists.add(s)
    await ownerDevice.db.setlistItems.add(item(s.id, 0))
    await ownerDevice.markPending('setlist', s.id)
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.setlists.get(s.id)).toMatchObject({ sharedTeamId: team.id })
    expect(await memberDevice.db.setlistItems.where('setlistId').equals(s.id).count()).toBe(1)

    await ownerDevice.db.setlistItems.add(item(s.id, 1))
    await ownerDevice.db.setlists.update(s.id, { updatedAt: Date.now() + 10 })
    await ownerDevice.markPending('setlist', s.id)
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.setlistItems.where('setlistId').equals(s.id).count()).toBe(2)
  })

  it('when the cloud copy is newer, its slots come along with it', async () => {
    const ownerDevice = await device(owner, 'owner@example.com')
    const team = await createTeam(ownerDevice, owner, [member])
    const memberDevice = await device(member, `${member.uid}@example.com`)

    const s = setlist(owner.uid, { sharedTeamId: team.id })
    await ownerDevice.db.setlists.add(s)
    await ownerDevice.markPending('setlist', s.id)
    await ownerDevice.sync()
    await memberDevice.sync()

    // The member adds a song and syncs…
    const added = item(s.id, 0)
    await memberDevice.db.setlistItems.add(added)
    await memberDevice.db.setlists.update(s.id, { updatedAt: s.updatedAt + 2000 })
    await memberDevice.markPending('setlist', s.id)
    await memberDevice.sync()

    // …while the owner made an older, unsynced edit: the newer cloud copy wins, with its slot
    await ownerDevice.db.setlists.update(s.id, { name: 'Older edit', updatedAt: s.updatedAt + 1000 })
    await ownerDevice.markPending('setlist', s.id)
    await ownerDevice.sync()
    expect(await ownerDevice.db.setlistItems.get(added.id)).toBeTruthy()
  })

  it('moving a setlist into a team removes the personal copy', async () => {
    const laptop = await device(owner, 'owner@example.com')
    const team = await createTeam(laptop, owner)
    const ipad = await device(owner, 'owner@example.com')

    const s = setlist(owner.uid)
    await laptop.db.setlists.add(s)
    await laptop.db.setlistItems.add(item(s.id, 0))
    await laptop.markPending('setlist', s.id)
    await laptop.sync()
    await ipad.sync()
    expect((await ipad.db.setlists.get(s.id))?.sharedTeamId).toBeUndefined()

    await laptop.db.setlists.update(s.id, { sharedTeamId: team.id, updatedAt: Date.now() + 10 })
    await laptop.markPending('setlist', s.id)
    await laptop.sync()

    const { getDoc, doc } = await import('firebase/firestore')
    expect((await getDoc(doc(owner.db, 'users', owner.uid, 'setlists', s.id))).exists()).toBe(false)
    expect((await getDoc(doc(owner.db, 'teams', team.id, 'setlists', s.id))).exists()).toBe(true)

    await ipad.sync()
    expect(await ipad.db.setlists.get(s.id)).toMatchObject({ sharedTeamId: team.id })
    expect(await ipad.db.setlistItems.where('setlistId').equals(s.id).count()).toBe(1)
    // The laptop keeps it too (its own sync must not revert the move)
    await laptop.sync()
    expect(await laptop.db.setlists.get(s.id)).toMatchObject({ sharedTeamId: team.id })
  })

  it('moving a setlist out of a team removes it for the other members', async () => {
    const ownerDevice = await device(owner, 'owner@example.com')
    const team = await createTeam(ownerDevice, owner, [member])
    const memberDevice = await device(member, `${member.uid}@example.com`)

    const s = setlist(owner.uid, { sharedTeamId: team.id })
    await ownerDevice.db.setlists.add(s)
    await ownerDevice.markPending('setlist', s.id)
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.setlists.get(s.id)).toBeTruthy()

    await ownerDevice.db.setlists.update(s.id, { sharedTeamId: undefined, updatedAt: Date.now() + 10 })
    await ownerDevice.markPending('setlist', s.id)
    await ownerDevice.sync()
    await memberDevice.sync()

    expect(await memberDevice.db.setlists.get(s.id)).toBeUndefined()
    expect(await ownerDevice.db.setlists.get(s.id)).toMatchObject({ name: 'Sunday' })
    expect((await ownerDevice.db.setlists.get(s.id))?.sharedTeamId).toBeUndefined()
  })

  it('a failed upload is reported but does not stop the download', async () => {
    const laptop = await device(owner, 'owner@example.com')
    const ipad = await device(owner, 'owner@example.com')

    const fromLaptop = setlist(owner.uid, { name: 'From laptop' })
    await laptop.db.setlists.add(fromLaptop)
    await laptop.markPending('setlist', fromLaptop.id)
    await laptop.sync()

    // A team the iPad believes it owns, but that doesn't exist in the cloud:
    // the rules reject the write.
    const ghostTeam: Team = {
      id: uid('ghost'), name: 'Ghost', ownerId: owner.uid, ownerEmail: '', ownerDisplayName: '',
      members: [], invites: [], createdAt: 0, updatedAt: 0,
    }
    await ipad.db.teams.put(ghostTeam)
    const stuck = setlist(owner.uid, { name: 'Stuck', sharedTeamId: ghostTeam.id })
    await ipad.db.setlists.add(stuck)
    await ipad.markPending('setlist', stuck.id)

    // Fresh device: the one-time repair pass hits the same rejection — it must not abort the sync
    await expect(ipad.sync()).rejects.toThrow(/^sync on device \d+ failed: sync\.uploadFailed.*Stuck/)
    expect(await ipad.db.setlists.get(fromLaptop.id)).toMatchObject({ name: 'From laptop' })

    // Later syncs keep reporting the stuck setlist, and keep downloading
    const later = setlist(owner.uid, { name: 'Later from laptop' })
    await laptop.db.setlists.add(later)
    await laptop.markPending('setlist', later.id)
    await laptop.sync()
    await expect(ipad.sync()).rejects.toThrow(/sync\.uploadFailed.*Stuck/)
    expect(await ipad.db.setlists.get(later.id)).toMatchObject({ name: 'Later from laptop' })
    expect(await ipad.db.setlists.get(fromLaptop.id)).toMatchObject({ name: 'From laptop' })
    expect(await ipad.db.syncStates.get(`setlist:${stuck.id}`)).toMatchObject({ status: 'pending' })
  })
})
