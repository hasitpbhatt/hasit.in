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

const entitlement = {
  tier: 'free',
  tier_label: 'Free',
  status: 'active',
  is_active: true,
  trial_ends_at: null,
  ends_at: null,
  note: null,
  source: 'default',
  features: { ai_tools: false },
}

test.describe('daily log from the dashboard', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  let posted: Record<string, unknown> | null = null

  test.beforeEach(async ({ page }) => {
    posted = null
    // 02:00 on 26 Oct in Kolkata is still 25 Oct in UTC. "Yesterday" must be
    // the member's 25 Oct, not the UTC calendar's 24 Oct.
    await page.clock.install({ time: new Date('2026-10-25T20:30:00Z') })

    await page.route('**/api/**', async (route) => {
      const request = route.request()
      const pathname = new URL(request.url()).pathname
      let body: unknown = {}

      if (pathname === '/api/me') body = { user: member }
      else if (pathname === '/api/fitness/entitlement') body = { entitlement }
      else if (pathname === '/api/fitness/notifications') body = { notifications: [] }
      else if (pathname === '/api/fitness/streaks') {
        body = {
          streaks: {
            user_id: member.id,
            current_streak: 2,
            longest_streak: 5,
            last_checkin: '2026-10-25',
            streak_freeze_used: 0,
            updated_at: 1,
          },
        }
      } else if (pathname === '/api/fitness/badges') body = { badges: [] }
      else if (pathname === '/api/fitness/profile') {
        body = { timezone: 'Asia/Kolkata', confirmed: true, detected: null, signedIn: true, onboarded: true }
      } else if (pathname === '/api/fitness/goals') body = { goals: [] }
      else if (pathname === '/api/fitness/log/today') {
        body = {
          logs: [],
          date: '2026-10-26',
          timezone: 'Asia/Kolkata',
          targets: { calorie_target: 1800, protein_target_g: 120, carbs_target_g: 200, fat_target_g: 60 },
        }
      } else if (pathname === '/api/fitness/habits') {
        body = {
          date: '2026-10-26',
          days: [{ date: '2026-10-26', water_ml: 500, protein_g: 40, sleep_hours: 7, stretch_min: 10 }],
          targets: { water_ml: 2500, protein_g: 120, sleep_hours: 8, stretch_min: 20 },
        }
      } else if (pathname === '/api/fitness/log' && request.method() === 'POST') {
        posted = request.postDataJSON()
        body = { log: { id: 'new-log' }, date: posted?.date ?? '2026-10-26' }
      }

      await route.fulfill({ json: body })
    })
  })

  test('renders the daily log and stays accessible at 390px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByLabel('Activity')).toBeVisible()

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    const accessibility = await new AxeBuilder({ page }).analyze()
    expect(accessibility.violations).toEqual([])
  })

  test('logs yesterday using the member timezone, not UTC', async ({ page }) => {
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Yesterday' }).click()
    await page.getByRole('button', { name: 'Log to yesterday' }).click()

    await expect.poll(() => posted?.date ?? null).toBe('2026-10-25')
    expect(['Asia/Kolkata', 'Asia/Calcutta']).toContain(posted?.timezone)
  })
})
