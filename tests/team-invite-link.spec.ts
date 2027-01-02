/**
 * Invite links: the link (with its token) is shown once to the owner, while
 * the stored team — which every member can read — holds only the token's hash.
 */

import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { createHash } from 'crypto'

async function openTeam(page: Page) {
  await page.goto('/')
  await page.locator('button').filter({ hasText: 'English' }).first().click()
  await page.locator('button').filter({ hasText: /local mode/i }).first().click()
  await page.locator('button').filter({ hasText: /^Skip$/i }).first().click()
  await expect(page).toHaveURL(/\/library/, { timeout: 8000 })
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('ChordCrewDB')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const tx = req.result.transaction('teams', 'readwrite')
      tx.objectStore('teams').put({
        id: 'team-link', name: 'Band', ownerId: 'local', ownerEmail: 'local@chordcrew', ownerDisplayName: 'Me',
        members: [], createdAt: 1, updatedAt: 1,
        invites: [{ email: 'guest@example.com', role: 'reader', invitedAt: 1 }],
      })
      tx.oncomplete = () => { req.result.close(); resolve() }
    }
  }))
  await page.goto('/teams/team-link')
}

const storedInvites = (page: Page) => page.evaluate(() => new Promise<Record<string, unknown>[]>(resolve => {
  const req = indexedDB.open('ChordCrewDB')
  req.onsuccess = () => {
    const get = req.result.transaction('teams').objectStore('teams').get('team-link')
    get.onsuccess = () => { req.result.close(); resolve(get.result.invites) }
  }
}))

test('a generated link works by token, but only its hash is stored; revoking removes just that invite', async ({ page }) => {
  await openTeam(page)
  await page.getByRole('button', { name: 'Share link' }).first().click()
  await page.getByRole('button', { name: /contributor/i }).first().click()

  const link = page.getByText(/\/join\/team-link\?token=/)
  await expect(link).toBeVisible()
  const token = new URL((await link.innerText()).trim()).searchParams.get('token')!
  expect(token.length).toBeGreaterThanOrEqual(20)

  const invites = await storedInvites(page)
  expect(invites).toHaveLength(2)
  expect(invites[1].tokenHash).toBe(createHash('sha256').update(token).digest('hex'))
  expect(JSON.stringify(invites)).not.toContain(token)

  await page.getByTitle('Revoke invite').last().click()
  await expect(link).toHaveCount(0)
  expect(await storedInvites(page)).toEqual([{ email: 'guest@example.com', role: 'reader', invitedAt: 1 }])
})
