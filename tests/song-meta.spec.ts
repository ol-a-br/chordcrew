import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

// Song metadata: the ChordPro text is the single source (src/utils/songMeta.ts).
// A song whose data fields disagree with its text asks the user which to keep.

async function waitForApp(page: Page) {
  await page.goto('/')
  const langBtn = page.locator('button').filter({ hasText: 'English' }).first()
  const onboarding = await langBtn.waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true).catch(() => false)
  if (onboarding) {
    await langBtn.click()
    await page.locator('button').filter({ hasText: /local mode/i }).first().click()
    await page.locator('button').filter({ hasText: /^Skip$/i }).first().click()
  }
  await expect(page).toHaveURL(/\/library/, { timeout: 8000 })
}

/** Seed a song straight into IndexedDB (bypassing normalization) — like data from an old app version. */
async function seedConflictSong(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const id = 'meta-conflict-' + Date.now()
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('ChordCrewDB')
      req.onsuccess = e => {
        const db = (e.target as IDBOpenDBRequest).result
        const tx = db.transaction(['books', 'songs'], 'readwrite')
        tx.objectStore('books').put({
          id: 'book-meta', title: 'Meta Book', description: '', author: 'local', ownerId: 'local',
          readOnly: false, shareable: false, createdAt: Date.now(), updatedAt: Date.now(),
        })
        tx.objectStore('songs').put({
          id, bookId: 'book-meta', title: 'Mittelpunkt', artist: '', tags: [], searchText: 'mittelpunkt',
          isFavorite: false, savedAt: Date.now(), updatedAt: Date.now(),
          transcription: {
            content: '{title: Mittelpunkt}\n{key: D}\n{tempo: 90}\n\n[D]Du bist der [G]Mittelpunkt',
            key: 'D', capo: 0, tempo: 111, timeSignature: '', duration: 0,
            chordNotation: 'standard', instrument: 'guitar', tuning: 'standard', format: 'chordpro',
          },
        })
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })
    return id
  })
}

test.describe('Song data vs. ChordPro text', () => {
  test('META-1: viewer asks which value to keep and writes it into the text', async ({ page }) => {
    await waitForApp(page)
    const id = await seedConflictSong(page)
    await page.goto(`/view/${id}`)

    const dialog = page.getByTestId('meta-conflict-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('90')
    await expect(dialog).toContainText('111')

    await dialog.locator('label').filter({ hasText: 'Song data' }).locator('input').check()
    await dialog.getByRole('button', { name: 'Apply' }).click()
    await expect(dialog).toBeHidden()

    // The chosen value now lives in the ChordPro text; no dialog in the editor
    await page.goto(`/editor/${id}`)
    await expect(page.locator('.cm-content')).toContainText('{tempo: 111}')
    await expect(page.getByTestId('meta-conflict-dialog')).toHaveCount(0)
  })

  test('META-2: "Decide later" closes the dialog; Curation lists the song', async ({ page }) => {
    await waitForApp(page)
    const id = await seedConflictSong(page)
    await page.goto(`/view/${id}`)
    await page.getByRole('button', { name: 'Decide later' }).click()
    await expect(page.getByTestId('meta-conflict-dialog')).toBeHidden()

    await page.goto('/curation')
    await page.getByRole('button', { name: /^Song data/ }).click()
    const list = page.getByTestId('meta-conflicts')
    await expect(list).toContainText('Mittelpunkt')
    await list.getByRole('button', { name: 'Keep ChordPro text for all' }).click()
    await expect(list).toContainText('No differences')
  })
})
