/**
 * Setlist detail page + export menu
 *
 *   SLX-1  Opening a setlist renders the page (regression: a hook placed after
 *          the loading early-return crashed every setlist into the ErrorBoundary)
 *   SLX-2  Export menu → "Copy as rich text" puts HTML + plain text on the clipboard
 *
 * Run: npx playwright test --project=chromium tests/setlist-export.spec.ts
 */

import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { randomUUID } from 'crypto'

async function waitForApp(page: Page) {
  await page.goto('/')
  const langBtn = page.locator('button').filter({ hasText: 'English' }).first()
  const onboarding = await langBtn.waitFor({ state: 'visible', timeout: 10_000 })
    .then(() => true).catch(() => false)
  if (onboarding) {
    await langBtn.click()
    await page.locator('button').filter({ hasText: /local mode/i }).first().click()
    await page.locator('button').filter({ hasText: /^Skip$/i }).first().click()
    await page.waitForURL(/\/library/, { timeout: 8000 })
  }
  await page.locator('aside').first().waitFor({ state: 'attached', timeout: 8000 })
}

async function seedSetlist(page: Page): Promise<string> {
  const d = {
    bookId: randomUUID(), songId: randomUUID(), setlistId: randomUUID(),
    dividerId: randomUUID(), itemId: randomUUID(), now: Date.now(),
  }
  await page.evaluate((d) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('ChordCrewDB')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const tx = req.result.transaction(['books', 'songs', 'setlists', 'setlistItems'], 'readwrite')
      tx.onerror = () => reject(tx.error)
      tx.oncomplete = () => resolve()
      tx.objectStore('books').put({
        id: d.bookId, title: 'Export Book', author: '', description: '',
        ownerId: 'local', readOnly: false, shareable: false, createdAt: d.now, updatedAt: d.now,
      })
      tx.objectStore('songs').put({
        id: d.songId, bookId: d.bookId, title: 'Way Maker', artist: 'Sinach',
        tags: [], searchText: 'way maker sinach', isFavorite: false, savedAt: d.now, updatedAt: d.now,
        transcription: {
          content: '{title: Way Maker}\n{artist: Sinach}\n{key: E}\n{tempo: 68}\n\n[E]You are [B]here',
          key: 'E', capo: 0, tempo: 68, timeSignature: '4/4', duration: 0,
          chordNotation: 'standard', instrument: 'guitar', tuning: 'standard', format: 'chordpro',
        },
      })
      tx.objectStore('setlists').put({
        id: d.setlistId, name: 'Export Test Setlist', date: '2026-12-06',
        ownerId: 'local', createdAt: d.now, updatedAt: d.now,
      })
      tx.objectStore('setlistItems').put({
        id: d.dividerId, setlistId: d.setlistId, order: 0, type: 'divider',
        dividerName: 'Opening', transposeOffset: 0,
      })
      tx.objectStore('setlistItems').put({
        id: d.itemId, setlistId: d.setlistId, order: 1, type: 'song', songId: d.songId,
        transposeOffset: 2, notes: 'start soft',
      })
    }
  }), d)
  return d.setlistId
}

test('SLX-1/2: setlist opens and copies as rich text', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are Chromium-only in Playwright')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await waitForApp(page)
  const setlistId = await seedSetlist(page)

  await page.goto(`/setlists/${setlistId}`)
  await expect(page.getByRole('heading', { name: 'Export Test Setlist' })).toBeVisible()
  await expect(page.getByText('Something went wrong')).toHaveCount(0)

  await page.getByTitle('Export setlist').click()
  await page.getByRole('menuitem', { name: /Copy as rich text/ }).click()
  await expect(page.getByText('Copied!')).toBeVisible()

  const clip = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    return {
      html: await (await item.getType('text/html')).text(),
      text: await (await item.getType('text/plain')).text(),
    }
  })
  // Slot transposed +2: E → F#
  expect(clip.text).toBe('Export Test Setlist – 2026-12-06\n\nOpening\n1. Way Maker – Sinach (F#, 68 BPM)\n   start soft')
  expect(clip.html).toContain('<b>Way Maker</b>')
})
