import { expect } from '../fixtures'
import type { Page } from '@playwright/test'

/** Complete the Auth emulator's fake Google account chooser (signInWithRedirect). */
export async function chooseAccountInEmulatorWidget(page: Page) {
  // We really left the app: the emulator's fake Google account chooser
  await expect(page).toHaveURL(/127\.0\.0\.1:9099\/emulator\/auth\/handler/)
  await page.waitForLoadState('load')
  // On a slow device the first tap can land before the widget's script has
  // attached its handlers — retry until the add-account form is open.
  await expect(async () => {
    await page.locator('#add-account-button').click()
    await expect(page.locator('#autogen-button')).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 30_000 })
  await page.locator('#autogen-button').click()
  await page.locator('#sign-in').click()
}
