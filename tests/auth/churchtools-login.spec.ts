import { test, expect } from '../fixtures'
import type { Page } from '@playwright/test'
import { chooseAccountInEmulatorWidget } from './helpers'

/**
 * Regression test for "pasting the ChurchTools token and pressing the button
 * does nothing". The token field used to close as soon as the button was
 * pressed — and the verification error was rendered inside that field, so a
 * failed login left the screen unchanged with no message at all.
 *
 * ChurchTools calls need a signed-in ChordCrew user (Firebase ID token), so
 * this runs against the Auth emulator (npm run test:auth). The /ct-api proxy
 * is stubbed with page.route — no real ChurchTools instance is contacted.
 */

const CT_URL = 'https://mychurch.church.tools'

async function signIn(page: Page) {
  await page.goto('/')
  await page.locator('button').filter({ hasText: 'English' }).first().click()
  await page.getByRole('button', { name: 'Sign in with Google' }).click()
  await chooseAccountInEmulatorWidget(page)
  await expect(page.getByText('Your song library')).toBeVisible({ timeout: 60_000 })
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Get started' }).click()
  await expect(page).toHaveURL(/\/library/)
}

test('ChurchTools login: a failed verification stays visible, a valid token connects', async ({ page }) => {
  await signIn(page)

  // Thursday's production failure: the proxy answered 404 for /whoami
  let whoami: { status: number; body: unknown } = {
    status: 404,
    body: { message: 'Not found', translatedMessage: 'Nicht gefunden', messageKey: 'error.notfound' },
  }
  await page.route('**/ct-api/whoami', route => route.fulfill({ status: whoami.status, json: whoami.body }))
  await page.route('**/ct-api/event/masterdata', route => route.fulfill({ json: { data: { songCategories: [] } } }))
  await page.route('**/ct-api/songs?**', route => route.fulfill({ json: { data: [], meta: { pagination: { lastPage: 1 } } } }))

  await page.goto('/settings')

  // An address that the proxy would refuse is rejected right away
  const urlInput = page.getByPlaceholder('https://mychurch.church.tools')
  await urlInput.fill('https://example.com')
  await urlInput.press('Enter')
  await expect(page.getByRole('alert')).toContainText('in the form https://yourchurch.church.tools')

  // A pasted subdomain without scheme is accepted and normalised
  await urlInput.fill('mychurch.church.tools/')
  await urlInput.press('Enter')
  await expect(page.getByRole('button', { name: 'Enter login token' })).toBeVisible()

  await page.getByRole('button', { name: 'Enter login token' }).click()
  const tokenInput = page.getByPlaceholder('Paste login token…')
  await tokenInput.fill('some-expired-token')
  await page.getByRole('button', { name: 'Save & verify' }).click()

  // The error is shown, names the church URL, and the field stays open for a retry
  await expect(page.getByText('Could not connect.')).toBeVisible()
  await expect(page.getByText(`ChurchTools at ${CT_URL} answered “not found” for /whoami`)).toBeVisible()
  await expect(page.getByRole('alert').getByText('GET /whoami @ mychurch.church.tools → HTTP 404 from ChurchTools (error.notfound): Nicht gefunden')).toBeVisible()
  await expect(tokenInput).toBeVisible()
  await expect(tokenInput).toHaveValue('some-expired-token')

  // …and it is in the diagnostics log for bug reports
  await expect(page.getByTestId('diag-log')).toContainText('GET /whoami @ mychurch.church.tools → HTTP 404')

  // A rejected token says so in plain words
  whoami = {
    status: 401,
    body: { message: 'No valid token', translatedMessage: 'Die Session ist abgelaufen', messageKey: 'exception.unauthorized' },
  }
  await page.getByRole('button', { name: 'Save & verify' }).click()
  await expect(page.getByText(/ChurchTools rejected the login token \(Die Session ist abgelaufen\)/)).toBeVisible()

  // A valid token connects and closes the field
  whoami = { status: 200, body: { data: { id: 84, firstName: 'Test', lastName: 'User' } } }
  await tokenInput.fill('valid-token')
  await page.getByRole('button', { name: 'Save & verify' }).click()
  await expect(page.getByText('Connected as')).toBeVisible()
  await expect(page.getByText('Test User')).toBeVisible()
  await expect(tokenInput).toHaveCount(0)
  await expect(page.getByText('Could not connect.')).toHaveCount(0)
})
