/**
 * Team isolation — what one team's space may do to the rest of a member's
 * library. All teams and personal content share the same local tables, keyed by
 * id, and everything inside a team document or team record is written by other
 * people. So a record downloaded from team T may only ever create or change
 * content that belongs to T on this device — never personal content and never
 * another team's, even when it names the same id.
 *
 * Ids are not secret: share links contain setlist ids, linked copies list the
 * ids of the personal originals, and team readers see every id of their team.
 *
 *   npm run test:firebase
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { doc, setDoc, getDoc } from 'firebase/firestore'
import { testUser, cleanupUsers, type TestUser } from './helpers'
import { device, uid, setlist, item, song, book, createTeam, type Device } from './devices'
import type { Team } from '@/types'

const FUTURE = Date.now() + 365 * 864e5

let victim: TestUser
let attacker: TestUser

beforeAll(async () => {
  victim = await testUser(uid('victim'))
  attacker = await testUser(uid('attacker'))
})

afterAll(async () => {
  vi.doUnmock('@/firebase')
  vi.doUnmock('@/i18n')
  vi.doUnmock('@/firebase/appCheckToken')
  vi.doUnmock('firebase/firestore')
  await cleanupUsers()
})

/** A team owned by the attacker that the victim has joined, and the victim's synced device. */
async function hostileTeam(): Promise<{ team: Team; victimDevice: Device; plant: (coll: string, id: string, data: object) => Promise<void> }> {
  const attackerDevice = await device(attacker, 'attacker@example.com')
  const team = await createTeam(attackerDevice, attacker, [victim])
  const victimDevice = await device(victim, 'victim@example.com')
  return {
    team, victimDevice,
    plant: (coll, id, data) => setDoc(doc(attacker.db, 'teams', team.id, coll, id), data),
  }
}

describe('a team cannot touch personal content', () => {
  it('personal songs, books and setlists are neither overwritten nor deleted', async () => {
    const { victimDevice: d, plant, team } = await hostileTeam()
    const b = book(victim.uid)
    const s = song(b.id, { title: 'Mine' })
    const l = setlist(victim.uid, { name: 'My Sunday' })
    const slot = item(l.id, 0, s.id)
    await d.db.books.add(b); await d.markPending('book', b.id)
    await d.db.songs.add(s); await d.markPending('song', s.id)
    await d.db.setlists.add(l); await d.db.setlistItems.add(slot); await d.markPending('setlist', l.id)
    await d.sync()

    const evilBook = book(attacker.uid, { sharedTeamId: team.id })
    await plant('books', evilBook.id, evilBook)
    await plant('books', b.id, { ...b, title: 'Hijacked', updatedAt: FUTURE })
    await plant('songs', s.id, { ...song(evilBook.id, { title: 'Hijacked' }), id: s.id, updatedAt: FUTURE })
    await plant('setlists', l.id, { ...l, name: 'Hijacked', sharedTeamId: team.id, updatedAt: FUTURE })
    await d.sync()

    expect(await d.db.books.get(b.id)).toMatchObject({ title: b.title })
    expect((await d.db.books.get(b.id))?.sharedTeamId).toBeUndefined()
    expect(await d.db.songs.get(s.id)).toMatchObject({ title: 'Mine', bookId: b.id })
    expect(await d.db.setlists.get(l.id)).toMatchObject({ name: 'My Sunday' })
    expect(await d.db.setlistItems.get(slot.id)).toMatchObject({ setlistId: l.id })

    for (const [entityType, entityId] of [['song', s.id], ['book', b.id], ['setlist', l.id]]) {
      await plant('deletions', entityId, { entityId, entityType, deletedAt: FUTURE })
    }
    await d.sync()
    expect(await d.db.songs.get(s.id)).toBeTruthy()
    expect(await d.db.books.get(b.id)).toBeTruthy()
    expect(await d.db.setlists.get(l.id)).toBeTruthy()
    expect(await d.db.setlistItems.get(slot.id)).toBeTruthy()
  })

  it('a team song cannot be planted in a personal book', async () => {
    const { victimDevice: d, plant } = await hostileTeam()
    const b = book(victim.uid)
    await d.db.books.add(b); await d.markPending('book', b.id)
    await d.sync()
    const planted = song(b.id, { title: 'Planted' })
    await plant('songs', planted.id, planted)
    await d.sync()
    expect(await d.db.songs.where('bookId').equals(b.id).count()).toBe(0)
  })
})

describe("a team cannot touch another team's content", () => {
  it("a reader cannot change or delete a team's content through a team of their own", async () => {
    const { victimDevice: d, plant, team: evilTeam } = await hostileTeam()
    const band = await createTeam(d, victim, [attacker], 'reader')
    const b = book(victim.uid, { sharedTeamId: band.id })
    const s = song(b.id, { title: 'Band song' })
    const l = setlist(victim.uid, { name: 'Band setlist', sharedTeamId: band.id })
    const slot = item(l.id, 0, s.id)
    await d.db.books.add(b); await d.markPending('book', b.id)
    await d.db.songs.add(s); await d.markPending('song', s.id)
    await d.db.setlists.add(l); await d.db.setlistItems.add(slot); await d.markPending('setlist', l.id)
    await d.sync()

    const evilList = setlist(attacker.uid, { sharedTeamId: evilTeam.id })
    await plant('books', b.id, { ...b, title: 'Hijacked', updatedAt: FUTURE })
    await plant('songs', s.id, { ...s, title: 'Hijacked', updatedAt: FUTURE })
    await plant('setlists', l.id, { ...l, name: 'Hijacked', updatedAt: FUTURE })
    await plant('setlists', evilList.id, evilList)
    await plant('setlistItems', slot.id, { ...slot, setlistId: evilList.id })   // would pull the slot out of the band's setlist
    await plant('deletions', s.id, { entityId: s.id, entityType: 'song', deletedAt: FUTURE })
    await d.sync()
    await d.sync()

    expect(await d.db.books.get(b.id)).toMatchObject({ title: b.title, sharedTeamId: band.id })
    expect(await d.db.songs.get(s.id)).toMatchObject({ title: 'Band song' })
    expect(await d.db.setlists.get(l.id)).toMatchObject({ name: 'Band setlist', sharedTeamId: band.id })
    expect(await d.db.setlistItems.get(slot.id)).toMatchObject({ setlistId: l.id })
  })

  it('a record whose inner id names other content is ignored', async () => {
    const { victimDevice: d, plant, team } = await hostileTeam()
    const l = setlist(victim.uid, { name: 'My Sunday' })
    await d.db.setlists.add(l); await d.markPending('setlist', l.id)
    await d.sync()
    await plant('setlists', uid('decoy'), { ...l, name: 'Hijacked', sharedTeamId: team.id, updatedAt: FUTURE })
    await d.sync()
    expect(await d.db.setlists.get(l.id)).toMatchObject({ name: 'My Sunday' })
  })

  it('a team setlist always stays labelled as that team’s', async () => {
    const { victimDevice: d, plant, team } = await hostileTeam()
    const disguised = setlist(attacker.uid, { name: 'Looks personal' })
    await plant('setlists', disguised.id, disguised)
    await d.sync()
    expect(await d.db.setlists.get(disguised.id)).toMatchObject({ sharedTeamId: team.id })
  })
})

describe('legitimate team changes still arrive', () => {
  it('edits and deletions of team songs reach the other members', async () => {
    const ownerDevice = await device(attacker, 'attacker@example.com')
    const team = await createTeam(ownerDevice, attacker, [victim])
    const memberDevice = await device(victim, 'victim@example.com')
    const b = book(attacker.uid, { sharedTeamId: team.id })
    const s = song(b.id, { title: 'First' })
    await ownerDevice.db.books.add(b); await ownerDevice.markPending('book', b.id)
    await ownerDevice.db.songs.add(s); await ownerDevice.markPending('song', s.id)
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.songs.get(s.id)).toMatchObject({ title: 'First' })

    await ownerDevice.db.songs.put({ ...s, ...song(b.id, { title: 'Second' }), id: s.id, updatedAt: s.updatedAt + 1000 })
    await ownerDevice.markPending('song', s.id)
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.songs.get(s.id)).toMatchObject({ title: 'Second' })

    // Deleting the book together with its songs removes both for the member
    for (const [type, id] of [['book', b.id], ['song', s.id]] as const) {
      await ownerDevice.markDeleted(type, id, [`users/${attacker.uid}/${type}s/${id}`, `teams/${team.id}/${type}s/${id}`])
    }
    await ownerDevice.db.songs.delete(s.id)
    await ownerDevice.db.books.delete(b.id)
    await new Promise(r => setTimeout(r, 1100))  // deletion must be newer than the edit above
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.songs.get(s.id)).toBeUndefined()
    expect(await memberDevice.db.books.get(b.id)).toBeUndefined()
  })

  it('a setlist moved from one team to another follows for members of both', async () => {
    const ownerDevice = await device(attacker, 'attacker@example.com')
    const from = await createTeam(ownerDevice, attacker, [victim])
    const to = await createTeam(ownerDevice, attacker, [victim])
    const memberDevice = await device(victim, 'victim@example.com')
    const l = setlist(attacker.uid, { sharedTeamId: from.id })
    await ownerDevice.db.setlists.add(l); await ownerDevice.markPending('setlist', l.id)
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.setlists.get(l.id)).toMatchObject({ sharedTeamId: from.id })

    await ownerDevice.db.setlists.update(l.id, { sharedTeamId: to.id, updatedAt: l.updatedAt + 1000 })
    await ownerDevice.markPending('setlist', l.id)
    await ownerDevice.sync()
    await memberDevice.sync()
    expect(await memberDevice.db.setlists.get(l.id)).toMatchObject({ sharedTeamId: to.id })
  })

  it('a fresh device gets a moved setlist even if an old app version left the personal copy behind', async () => {
    const mover = await device(victim, 'victim@example.com')
    const team = await createTeam(mover, victim)
    const l = setlist(victim.uid, { sharedTeamId: team.id, updatedAt: Date.now() + 1000 })
    await mover.db.setlists.add(l); await mover.markPending('setlist', l.id)
    await mover.sync()
    await setDoc(doc(victim.db, 'users', victim.uid, 'setlists', l.id),
      { id: l.id, name: 'Before the move', ownerId: victim.uid, createdAt: 1, updatedAt: 1 })
    await mover.sync()   // notices and removes the leftover
    expect(await mover.db.setlists.get(l.id)).toMatchObject({ sharedTeamId: team.id })

    const fresh = await device(victim, 'victim@example.com')
    await fresh.sync()
    expect(await fresh.db.setlists.get(l.id)).toMatchObject({ name: 'Sunday', sharedTeamId: team.id })
  })

  it('an owner device that missed a member removal does not bring the member back', async () => {
    const first = await device(attacker, 'attacker@example.com')
    const team = await createTeam(first, attacker, [victim])
    const stale = await first.db.teams.get(team.id) as Team
    await first.syncTeam({ ...stale, members: [], updatedAt: stale.updatedAt + 1 })

    await first.syncTeam({ ...stale, name: 'Renamed offline', updatedAt: stale.updatedAt + 2 })
    const cloud = (await getDoc(doc(attacker.db, 'teams', team.id))).data() as Team
    expect(cloud.name).toBe('Renamed offline')
    expect(cloud.memberIds).toEqual([attacker.uid])
    expect((await first.db.teams.get(team.id))?.members).toEqual([])
  })
})

describe('a device the server refuses (App Check)', () => {
  /** The victim owns a team song; another team holds a record with the same id. */
  async function contestedSong(refuses: (path: string) => boolean) {
    let refusing = false
    const d = await device(victim, 'victim@example.com', {
      refuses: path => refusing && refuses(path),
      get appCheck() { return refusing ? { ok: false as const, code: 'appCheck/recaptcha-error' } : { ok: true as const } },
    })
    const mine = await createTeam(d, victim)
    const b = book(victim.uid, { sharedTeamId: mine.id })
    const s = song(b.id, { title: 'Ours' })
    await d.db.books.add(b); await d.markPending('book', b.id)
    await d.db.songs.add(s); await d.markPending('song', s.id)
    await d.sync()

    const other = await createTeam(await device(attacker, 'attacker@example.com'), attacker, [victim])
    const otherBook = book(attacker.uid, { sharedTeamId: other.id })
    await setDoc(doc(attacker.db, 'teams', other.id, 'books', otherBook.id), otherBook)
    await setDoc(doc(attacker.db, 'teams', other.id, 'songs', s.id),
      { ...song(otherBook.id, { title: 'Theirs' }), id: s.id, updatedAt: FUTURE })
    return { d, s, refuse: () => { refusing = true } }
  }

  it('does not mistake the refusal for having left the team', async () => {
    const { d, s, refuse } = await contestedSong(path => path.includes('/songs/') || path === `users/${victim.uid}`)
    refuse()
    await d.sync().catch(() => {})
    expect(await d.db.songs.get(s.id)).toMatchObject({ title: 'Ours' })
  })

  it('still replaces the leftover copy when only that team is off limits', async () => {
    const { d, s, refuse } = await contestedSong(path => path.includes('/songs/'))
    refuse()
    await d.sync().catch(() => {})
    expect(await d.db.songs.get(s.id)).toMatchObject({ title: 'Theirs' })
  })

  it('says why the sync failed instead of "permission denied", and keeps the change queued', async () => {
    let refusing = false
    const d = await device(victim, 'victim@example.com', {
      refuses: () => refusing,
      get appCheck() { return refusing ? { ok: false as const, code: 'appCheck/recaptcha-error' } : { ok: true as const } },
    })
    await d.sync()
    const b = book(victim.uid)
    await d.db.books.add(b); await d.markPending('book', b.id)
    refusing = true
    await expect(d.sync()).rejects.toThrow(/sync\.appCheckFailed.*recaptcha-error/)
    refusing = false
    await d.sync()
    expect(await d.db.syncStates.get(`book:${b.id}`)).toMatchObject({ status: 'clean' })
  })
})

describe('invite links', () => {
  it("the owner's sync hashes raw tokens left by older app versions, for members' devices too", async () => {
    const ownerDevice = await device(attacker, 'attacker@example.com')
    const team = await createTeam(ownerDevice, attacker, [victim], 'reader')
    const old = { ...team, invites: [{ email: '', role: 'contributor' as const, invitedAt: 1, token: 'raw-secret' }] }
    await setDoc(doc(attacker.db, 'teams', team.id), old)
    const memberDevice = await device(victim, 'victim@example.com')
    await memberDevice.sync()
    expect(JSON.stringify(await memberDevice.db.teams.get(team.id))).toContain('raw-secret')

    await ownerDevice.sync()
    await memberDevice.sync()
    for (const d of [ownerDevice, memberDevice]) {
      const local = await d.db.teams.get(team.id)
      expect(JSON.stringify(local)).not.toContain('raw-secret')
      expect(local?.invites[0].tokenHash).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})
