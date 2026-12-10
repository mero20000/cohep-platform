import type { QueryClient } from '@tanstack/react-query'

/**
 * Identity of the signed-in session, for react-query keys that cache per-user data.
 *
 * Logout and login are client-side navigations (router.push), so the root QueryClient
 * survives them: a cache entry whose key does not name the user would be served to the
 * next person who signs in on the same tab. Keys built with this value change as soon as
 * the stored user (or, for the demo guest, who has no stored user, the token subject) does.
 */
export function getSessionScope(): string {
  if (typeof window === 'undefined') return ''
  try {
    const stored = localStorage.getItem('user')
    const id = stored ? JSON.parse(stored)?.id : null
    if (id) return String(id)
  } catch {}
  try {
    const token = localStorage.getItem('niangelos_token')
    const payload = token?.split('.')[1]
    if (payload) {
      const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
      if (json?.sub) return String(json.sub)
    }
  } catch {}
  return ''
}

let registered: QueryClient | null = null

/** Called by the root Providers so auth code outside the React tree can reach the cache. */
export function registerSessionQueryClient(client: QueryClient | null): void {
  registered = client
}

/**
 * Drops every cached query. Called on logout and right before entering a new session, so
 * nothing fetched for the previous user (school identity, badge counts, lists) is reused.
 * A no-op when no client is registered (e.g. tests that render a page on its own).
 */
export function clearSessionCache(): void {
  registered?.clear()
}
