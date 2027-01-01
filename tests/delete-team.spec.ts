/**
 * Deleting a team takes a deliberate decision: the owner has to type the
 * team's name; clicks, Enter and partial names do nothing. What gets deleted in
 * the cloud and on other devices is covered by tests/firebase/teamDeletion.test.ts.
 */

import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

async function openTeam(page: Page, ownerId = 'local') {
  await page.goto('/')
  await page.locator('button').filter({ hasText: 'English' }).first().click()
  await page.locator('button').filter({ hasText: /local mode/i }).first().click()
  await page.locator('button').filter({ hasText: /^Skip$/i }).first().click()
  await expect(page).toHaveURL(/\/library/, { timeout: 8000 })
  await page.evaluate(owner => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('ChordCrewDB')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const tx = req.result.transaction(['teams', 'books', 'songs', 'setlists', 'setlistItems'], 'readwrite')
      const times = { createdAt: 1, updatedAt: 1 }
      tx.objectStore('teams').put({
        id: 'team-del', name: 'Worship Band', ownerId: owner, ownerEmail: 'o@example.com', ownerDisplayName: 'Owner', invites: [], ...times,
        members: [{ userId: owner === 'local' ? 'm1' : 'local', email: 'm@example.com', displayName: 'Mia', role: 'contributor' }],
      })
      for (const [id, team] of [['team', 'team-del'], ['own', undefined]] as const) {
        tx.objectStore('books').put({ id: `book-${id}`, title: id, author: '', ownerId: 'local', readOnly: false, shareable: true, ...times, ...(team ? { sharedTeamId: team } : {}) })
        tx.objectStore('songs').put({
          id: `song-${id}`, bookId: `book-${id}`, title: id, artist: '', tags: [], searchText: id, isFavorite: false, savedAt: 1, updatedAt: 1,
          transcription: { content: `{title: ${id}}\n[C]La`, key: '', capo: 0, tempo: 0, timeSignature: '', duration: 0, chordNotation: 'standard', instrument: 'guitar', tuning: 'standard', format: 'chordpro' },
        })
        tx.objectStore('setlists').put({ id: `list-${id}`, name: id, ownerId: 'local', ...times, ...(team ? { sharedTeamId: team } : {}) })
        tx.objectStore('setlistItems').put({ id: `item-${id}`, setlistId: `list-${id}`, order: 0, type: 'song', songId: `song-${id}`, transposeOffset: 0 })
      }
      tx.oncomplete = () => { req.result.close(); resolve() }
      tx.onerror = () => reject(tx.error)
    }
  }), ownerId)
  await page.goto('/teams/team-del')
  await expect(page.getByRole('heading', { name: 'Worship Band' })).toBeVisible()
}

const storedIds = (page: Page) => page.evaluate(() => new Promise<string[]>(resolve => {
  const req = indexedDB.open('ChordCrewDB')
  req.onsuccess = () => {
    const stores = ['teams', 'books', 'songs', 'setlists', 'setlistItems']
    const tx = req.result.transaction(stores)
    const ids: string[] = []
    for (const s of stores) tx.objectStore(s).getAllKeys().onsuccess = e => ids.push(...((e.target as IDBRequest).result as string[]))
    tx.oncomplete = () => { req.result.close(); resolve(ids.sort()) }
  }
}))

const OWN = ['book-own', 'item-own', 'list-own', 'song-own']
const EVERYTHING = [...OWN, 'book-team', 'item-team', 'list-team', 'song-team', 'team-del'].sort()

test('nothing is deleted until the team name has been typed and the button pressed', async ({ page }) => {
  await openTeam(page)
  await page.getByRole('button', { name: 'Delete Team' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('1 song')
  await expect(dialog).toContainText('1 setlist')
  await expect(dialog).toContainText('1 member loses access')
  await expect(dialog).toContainText('cannot be undone')
  // The backdrop covers the whole page, so nothing behind it can be tapped
  expect(await dialog.locator('..').boundingBox()).toMatchObject({ x: 0, y: 0 })

  const button = dialog.getByRole('button', { name: 'Delete for everyone' })
  const input = dialog.getByRole('textbox')
  await expect(button).toBeDisabled()
  for (const text of ['delete', 'Worship', 'Worship Ban']) {
    await input.fill(text)
    await expect(button).toBeDisabled()
  }
  // Even with the right name, Enter alone does nothing
  await input.fill('Worship Band')
  await expect(button).toBeEnabled()
  await input.press('Enter')
  await expect(dialog).toBeVisible()
  expect(await storedIds(page)).toEqual(EVERYTHING)

  // Cancelling forgets what was typed
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Delete Team' }).click()
  await expect(input).toHaveValue('')
  await expect(button).toBeDisabled()
  expect(await storedIds(page)).toEqual(EVERYTHING)

  await input.fill('Worship Band')
  await button.click()
  await expect(page).toHaveURL(/\/teams$/)
  expect(await storedIds(page)).toEqual(OWN)
})

test('only the owner is offered to delete the team', async ({ page }) => {
  await openTeam(page, 'someone-else')
  await expect(page.getByText('Your role in this team:')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete Team' })).toHaveCount(0)
})
