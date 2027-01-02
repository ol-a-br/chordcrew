/**
 * Deleting a team removes it entirely: in the cloud (deleteTeam Cloud Function,
 * functions/src/teams.ts) and on every member's devices (src/sync/teamDeletion.ts)
 * — and removes nothing else.
 *
 *   npm run test:firebase
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, setDoc, Timestamp } from 'firebase/firestore'
import { PROJECT, FIRESTORE, testUser, cleanupUsers, type TestUser } from './helpers'
import { device, uid, setlist, item, song, book, createTeam, type Device } from './devices'
import type { Team } from '@/types'

const SUBCOLLECTIONS = ['songs', 'books', 'setlists', 'setlistItems', 'deletions', 'noteIndicators']

let env: RulesTestEnvironment
let owner: TestUser
let member: TestUser
let stranger: TestUser

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: FIRESTORE })
  owner = await testUser(uid('del-owner'))
  member = await testUser(uid('del-member'))
  stranger = await testUser(uid('del-stranger'))
})

afterAll(async () => {
  vi.doUnmock('@/firebase')
  vi.doUnmock('@/i18n')
  await cleanupUsers()
  await env.cleanup()
})

/** Everything stored under a team, read past the rules: ['', 'songs/abc', …]; '' is the team itself. */
async function cloudDocs(teamId: string): Promise<string[]> {
  const found: string[] = []
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore()
    if ((await getDoc(doc(db, 'teams', teamId))).exists()) found.push('')
    for (const coll of SUBCOLLECTIONS) {
      (await getDocs(collection(db, 'teams', teamId, coll))).forEach(d => found.push(`${coll}/${d.id}`))
    }
  })
  return found
}

/** Add a book, a song and a setlist with one slot — to a team, or personal without `teamId`. */
async function addContent(d: Device, user: TestUser, teamId?: string) {
  const b = book(user.uid, { sharedTeamId: teamId })
  const s = song(b.id)
  const l = setlist(user.uid, { sharedTeamId: teamId })
  const slot = item(l.id, 0, s.id)
  await d.db.books.add(b); await d.markPending('book', b.id)
  await d.db.songs.add(s); await d.markPending('song', s.id)
  await d.db.setlists.add(l); await d.db.setlistItems.add(slot); await d.markPending('setlist', l.id)
  return { b, s, l, slot }
}

/** Which of the content is on the device? */
async function present(d: Device, { b, s, l, slot }: Awaited<ReturnType<typeof addContent>>): Promise<boolean[]> {
  return [
    !!await d.db.books.get(b.id), !!await d.db.songs.get(s.id),
    !!await d.db.setlists.get(l.id), !!await d.db.setlistItems.get(slot.id),
  ]
}
const ALL = [true, true, true, true]
const NONE = [false, false, false, false]

describe('deleting a team', () => {
  it('removes it from the cloud and from every device of every member, and nothing else', async () => {
    const laptop = await device(owner, 'owner@example.com')
    const ipad = await device(owner, 'owner@example.com')
    const memberDevice = await device(member, 'member@example.com')
    const team = await createTeam(laptop, owner, [member])
    const otherTeam = await createTeam(laptop, owner, [member])

    const inTeam = await addContent(laptop, owner, team.id)
    const inOtherTeam = await addContent(laptop, owner, otherTeam.id)
    const ownersOwn = await addContent(laptop, owner)
    const membersOwn = await addContent(memberDevice, member)
    await laptop.sync()
    await ipad.sync()
    await memberDevice.sync()
    await setDoc(doc(member.db, 'teams', team.id, 'noteIndicators', inTeam.s.id), { songId: inTeam.s.id, hasNotes: true })

    // The member edits a team song — which stores a copy in their personal space…
    await memberDevice.db.songs.update(inTeam.s.id, { updatedAt: Date.now() + 1000 })
    await memberDevice.markPending('song', inTeam.s.id)
    await memberDevice.sync()
    const personalCopy = doc(member.db, 'users', member.uid, 'songs', inTeam.s.id)
    expect((await getDoc(personalCopy)).exists()).toBe(true)
    // …and copies it into a personal book
    const rescued = song(membersOwn.b.id, { title: 'Rescued', linkedSongIds: [inTeam.s.id] })
    await memberDevice.db.songs.add(rescued)
    await memberDevice.markPending('song', rescued.id)
    expect((await cloudDocs(team.id)).length).toBeGreaterThan(4)

    await laptop.deleteTeam(team.id)

    // Cloud: nothing left, at once
    expect(await cloudDocs(team.id)).toEqual([])
    // Owner's device: gone at once, without a sync
    expect(await laptop.db.teams.get(team.id)).toBeUndefined()
    expect(await present(laptop, inTeam)).toEqual(NONE)

    // Member, with an unsynced change to the deleted team: syncs without an error
    await memberDevice.db.songs.update(inTeam.s.id, { updatedAt: Date.now() + 5000 })
    await memberDevice.markPending('song', inTeam.s.id)
    await memberDevice.sync()
    await ipad.sync()
    await laptop.sync()
    for (const d of [laptop, ipad, memberDevice]) {
      expect(await d.db.teams.get(team.id)).toBeUndefined()
      expect(await present(d, inTeam)).toEqual(NONE)
      expect(await d.db.syncStates.get(`song:${inTeam.s.id}`)).toBeUndefined()
      expect(await d.db.teams.get(otherTeam.id)).toBeTruthy()
      expect(await present(d, inOtherTeam)).toEqual(ALL)
    }
    expect((await getDoc(personalCopy)).exists()).toBe(false)
    expect(await present(laptop, ownersOwn)).toEqual(ALL)
    expect(await present(memberDevice, membersOwn)).toEqual(ALL)
    expect(await memberDevice.db.songs.get(rescued.id)).toMatchObject({ title: 'Rescued' })

    // It stays gone: later syncs and brand-new devices don't bring it back
    await memberDevice.sync()
    expect(await present(memberDevice, inTeam)).toEqual(NONE)
    for (const [user, email] of [[owner, 'owner@example.com'], [member, 'member@example.com']] as const) {
      const fresh = await device(user, email)
      await fresh.sync()
      expect(await fresh.db.teams.get(team.id)).toBeUndefined()
      expect(await present(fresh, inTeam)).toEqual(NONE)
      expect(await present(fresh, inOtherTeam)).toEqual(ALL)
    }
    expect(await cloudDocs(team.id)).toEqual([])
  })

  it('is reserved to the owner', async () => {
    const d = await device(owner, 'owner@example.com')
    const team = await createTeam(d, owner, [member], 'contributor')
    await addContent(d, owner, team.id)
    await d.sync()
    const before = await cloudDocs(team.id)
    const anon = await testUser(null)
    for (const user of [member, stranger, anon]) {
      await expect(user.call('deleteTeam', { teamId: team.id })).rejects.toThrow()
    }
    expect(await cloudDocs(team.id)).toEqual(before)
    expect((await getDoc(doc(member.db, 'teams', team.id))).data()).toMatchObject({ memberIds: expect.arrayContaining([member.uid]) })
  })

  it('a failed deletion is reported and leaves the device untouched', async () => {
    const d = await device(member, 'member@example.com')
    const team = await createTeam(await device(owner, 'owner@example.com'), owner, [member])
    await d.sync()
    // "a/b" makes the function reject the call — any error but "no such team" must surface
    await expect(d.deleteTeam(`${team.id}/songs/x`)).rejects.toThrow()
    expect(await d.db.teams.get(team.id)).toBeTruthy()
  })

  it('open invites stop working', async () => {
    const d = await device(owner, 'owner@example.com')
    const team = await createTeam(d, owner)
    await d.syncTeam({ ...team, invites: [{ email: '', role: 'reader', invitedAt: 1, token: 'late-token' }] })
    await d.deleteTeam(team.id)
    await expect(stranger.call('acceptInvite', { teamId: team.id, token: 'late-token' })).rejects.toThrow()
  })

  it("removes the owner's share links of its setlists, but never anyone else's", async () => {
    const d = await device(owner, 'owner@example.com')
    const team = await createTeam(d, owner)
    const { l } = await addContent(d, owner, team.id)
    await d.sync()
    const share = (u: TestUser) => ({
      encoded: 'x', setlistName: 'Sunday', ownerId: u.uid,
      createdAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() + 864e5),
    })
    await setDoc(doc(owner.db, 'shares', l.id), share(owner))
    // A stranger's setlist id, planted into the team to have their share deleted
    const foreign = setlist(stranger.uid)
    await setDoc(doc(stranger.db, 'shares', foreign.id), share(stranger))
    await setDoc(doc(owner.db, 'teams', team.id, 'setlists', foreign.id), foreign)

    await d.deleteTeam(team.id)
    expect((await getDoc(doc(stranger.db, 'shares', l.id))).exists()).toBe(false)
    expect((await getDoc(doc(stranger.db, 'shares', foreign.id))).exists()).toBe(true)
  })

  it('cannot be used to write into the log of people who never joined', async () => {
    const d = await device(owner, 'owner@example.com')
    const team = await createTeam(d, owner)
    // members[] is only for display and not checked by the rules; memberIds is
    await setDoc(doc(owner.db, 'teams', team.id), {
      members: [{ userId: stranger.uid, email: '', displayName: '', role: 'reader' }],
    } satisfies Partial<Team>, { merge: true })
    // A contributor-written document inside a team must not pass for a team
    await setDoc(doc(owner.db, 'teams', team.id, 'songs', 'fake'), { id: 'fake', ownerId: owner.uid, memberIds: [stranger.uid] })
    await expect(owner.call('deleteTeam', { teamId: `${team.id}/songs/fake` })).rejects.toThrow()
    await d.deleteTeam(team.id)
    expect((await getDocs(collection(stranger.db, 'users', stranger.uid, 'deletions'))).size).toBe(0)
  })
})
