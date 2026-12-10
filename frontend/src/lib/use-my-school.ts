'use client'
import { useQuery } from '@tanstack/react-query'
import { http } from './http-client'
import { getSessionScope } from './session-scope'

/** Prefix of every schools/me query; the full key adds the session scope (signed-in user). */
export const MY_SCHOOL_KEY = ['school', 'me'] as const

/**
 * The caller's own school (GET /users/schools/me), shared by the dashboard shell and the
 * students, servants and parents pages so the identity is fetched once per session.
 *
 * Logout and login are client-side navigations, so the root QueryClient outlives a session.
 * The key therefore carries the signed-in user (getSessionScope), and the auth flows also clear
 * the cache (clearSessionCache): a second user signing in on the same tab, or a staff user
 * switching to the demo, always refetches instead of seeing the previous school and church.
 * Switching school reloads the page. No retry: each caller keeps the single-request error
 * handling it had before.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useMySchoolQuery<T = any>() {
  return useQuery<T | null>({
    queryKey: [...MY_SCHOOL_KEY, getSessionScope()],
    queryFn: async () => (await http.get<T>('/users/schools/me')) ?? null,
    staleTime: 10 * 60 * 1000,
    retry: false,
  })
}
