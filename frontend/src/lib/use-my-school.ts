'use client'
import { useQuery } from '@tanstack/react-query'
import { http } from './http-client'

export const MY_SCHOOL_KEY = ['school', 'me'] as const

/**
 * The caller's own school (GET /users/schools/me), shared by the dashboard shell and the
 * students, servants and parents pages so the identity is fetched once per session.
 *
 * Switching school reloads the page and logout is a full redirect, so the in-memory cache
 * never outlives the scope it was fetched for. No retry: each caller keeps the single-request
 * error handling it had before.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useMySchoolQuery<T = any>() {
  return useQuery<T | null>({
    queryKey: MY_SCHOOL_KEY,
    queryFn: async () => (await http.get<T>('/users/schools/me')) ?? null,
    staleTime: 10 * 60 * 1000,
    retry: false,
  })
}
