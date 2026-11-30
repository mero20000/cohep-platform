import { test, expect, type Page } from '@playwright/test'
import { ROLES } from '../support/roles'
import { mockApi } from '../support/mock-api'

/**
 * Phone layout sweep: every dashboard page the roles can reach must fit the screen (no sideways page
 * scroll) in English and Arabic. Wide tables are allowed to scroll inside their own container, so the
 * check is on the document, and the offending elements are listed to make a failure actionable.
 */

const STAFF_ROUTES = [
  '/dashboard', '/dashboard/students', '/dashboard/servants', '/dashboard/parents', '/dashboard/reports',
  '/dashboard/group-report', '/dashboard/level-report', '/dashboard/liturgy-verification', '/dashboard/liturgy',
  '/dashboard/attendance', '/dashboard/attendance/mark', '/dashboard/attendance/sessions', '/dashboard/assessments',
  '/dashboard/curriculum', '/dashboard/gamification', '/dashboard/announcements', '/dashboard/pending-registrations',
  '/dashboard/my-class', '/dashboard/briefing', '/dashboard/notifications', '/dashboard/settings', '/dashboard/diocese',
  '/dashboard/hymn-review', '/dashboard/subscribers', '/dashboard/feedback',
]

async function overflowers(page: Page, attempt = 0): Promise<{ docWidth: number; vw: number; out: string[] }> {
  // Some routes redirect (e.g. /dashboard/attendance); measure only once navigation has settled.
  try {
    return await measure(page)
  } catch (e) {
    if (attempt >= 3 || !/context was destroyed|navigation|reading 'querySelectorAll'/i.test(String(e))) throw e
    await page.waitForLoadState('load').catch(() => {})
    await page.waitForLoadState('networkidle').catch(() => {})
    return overflowers(page, attempt + 1)
  }
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const vw = window.innerWidth
    const out: string[] = []
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (r.right > vw + 1 || r.left < -1) {
        // Ignore anything inside a container that scrolls on purpose.
        let p: HTMLElement | null = el.parentElement
        let scrollsInside = false
        while (p && p !== document.body) {
          const ox = getComputedStyle(p).overflowX
          if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') { scrollsInside = true; break }
          p = p.parentElement
        }
        if (!scrollsInside) out.push(`${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(/\s+/).slice(0, 3).join('.') : ''} (${Math.round(r.left)}→${Math.round(r.right)})`)
      }
      if (out.length >= 6) break
    }
    return { docWidth: document.documentElement.scrollWidth, vw, out }
  })
}

for (const lang of ['en', 'ar'] as const) {
  for (const roleKey of ['super_admin', 'servant'] as const) {
    test.describe(`layout sweep · ${lang} · ${roleKey}`, () => {
      const role = ROLES.find(r => r.key === roleKey)!
      for (const route of STAFF_ROUTES) {
        test(route, async ({ page }, info) => {
          await page.addInitScript((l) => localStorage.setItem('niangelos_language', l), lang)
          const api = await mockApi(page, role)
          await page.goto(route)
          await page.waitForLoadState('networkidle').catch(() => {})
          await page.waitForTimeout(400) // let client-side redirects land
          const { docWidth, vw, out } = await overflowers(page)
          info.annotations.push({ type: 'overflow', description: `doc ${docWidth} / viewport ${vw}; ${out.join(' | ') || 'none'}` })
          if (api.errors.length) info.annotations.push({ type: 'runtime errors (mock data)', description: api.errors.slice(0, 2).join(' | ') })
          expect(docWidth, `page scrolls sideways: ${out.join(' | ')}`).toBeLessThanOrEqual(vw + 1)
        })
      }
    })
  }
}

test.describe('role gate (presentation)', () => {
  test('a servant on a super-admin-only page sees a clear no-access card, not a broken screen', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('niangelos_language', 'en'))
    await mockApi(page, ROLES.find(r => r.key === 'servant')!)
    await page.goto('/dashboard/diocese')
    await expect(page.getByText(/don't have access/i)).toBeVisible()
    await expect(page.getByRole('link', { name: /dashboard/i }).first()).toBeVisible()
  })
  test('a super admin still gets the page', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('niangelos_language', 'en'))
    await mockApi(page, ROLES.find(r => r.key === 'super_admin')!)
    await page.goto('/dashboard/diocese')
    await expect(page.getByText(/don't have access/i)).toHaveCount(0)
  })
})
