import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const member = {
  id: 'e2e-user',
  email: 'e2e@example.com',
  username: 'e2e-member',
  display_name: null,
  avatar_url: null,
  referral_code: 'E2E123',
  balance_credits: 0,
  role: 'user',
  tier: 'free',
  email_verified: 1,
  referred_by: null,
  created_at: 1,
  updated_at: 1,
}

test.beforeEach(async ({ page }) => {
  let optedIn = false

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    let body: unknown = {}

    if (pathname === '/api/me') body = { user: member }
    else if (pathname === '/api/fitness/streaks') body = { streaks: null }
    else if (pathname === '/api/fitness/profile') {
      body = { timezone: 'UTC', confirmed: true, detected: null, signedIn: true, onboarded: true }
    } else if (pathname === '/api/fitness/notifications') body = { notifications: [] }
    else if (pathname === '/api/fitness/leaderboard/visibility' && request.method() === 'PUT') {
      optedIn = request.postDataJSON().opt_in === true
      body = { optedIn }
    } else if (pathname === '/api/fitness/leaderboard') {
      body = {
        optedIn,
        weekStart: '2026-10-19',
        weekEnd: '2026-10-25',
        timezone: 'UTC',
        leaderboard: optedIn
          ? [{ username: member.username, avatar_url: null, is_current_user: true, workout_minutes: 45 }]
          : [],
      }
    } else if (pathname === '/api/fitness/data/export') {
      body = { scope: 'fitness_application_data', data: { logs: [] } }
    } else if (pathname === '/api/fitness/data/delete') {
      body = { deleted: true, scope: 'fitness_application_data' }
    }

    await route.fulfill({ json: body })
  })
})

test('leaderboard requires an explicit opt-in and stays accessible', async ({ page }) => {
  await page.goto('/leaderboard')

  const share = page.getByRole('checkbox', { name: 'Show me on this week’s leaderboard' })
  await expect(share).toBeVisible()
  await expect(share).not.toBeChecked()
  await share.click()
  await expect(share).toBeChecked({ timeout: 5000 })
  await expect(page.getByText('45 workout minutes this week')).toBeVisible()

  const accessibility = await new AxeBuilder({ page }).analyze()
  expect(accessibility.violations).toEqual([])

})

test('privacy controls fit a mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Your data' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  const accessibility = await new AxeBuilder({ page }).analyze()
  expect(accessibility.violations).toEqual([])
})

test('privacy controls require exact confirmation and export a file', async ({ page }) => {
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Your data' })).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download my data' }).click()
  expect((await downloadPromise).suggestedFilename()).toBe('fitness-data-export.json')

  const deleteButton = page.getByRole('button', { name: 'Delete my Fitness data' })
  await expect(deleteButton).toBeDisabled()
  await page.getByLabel('Type DELETE MY FITNESS DATA to confirm').fill('DELETE MY FITNESS DATA')
  await expect(deleteButton).toBeEnabled()

  const accessibility = await new AxeBuilder({ page }).analyze()
  expect(accessibility.violations).toEqual([])
  const deletionRequest = page.waitForRequest(
    (request) => request.url().endsWith('/api/fitness/data/delete') && request.method() === 'POST',
  )
  await deleteButton.click()
  expect((await deletionRequest).postDataJSON()).toEqual({ confirmation: 'DELETE MY FITNESS DATA' })
  await expect(page).toHaveURL(/\/login$/)
})
