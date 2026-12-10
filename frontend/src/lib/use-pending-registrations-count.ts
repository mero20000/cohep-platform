'use client'
import { useQuery } from '@tanstack/react-query'
import { http } from './http-client'
import { getSessionScope } from './session-scope'

/** Prefix of every pending-registrations badge query. Invalidate it after approve/reject. */
export const PENDING_REGISTRATIONS_BADGE_KEY = ['badge', 'pending-registrations'] as const

/**
 * Number of pending student registrations visible to the caller (group-scoped on the backend).
 * 0 when disabled or on error.
 *
 * Cached with react-query so the dashboard shell no longer refetches the list on every
 * navigation. The backend scopes the list by the caller's groups, so the key carries the
 * signed-in user as well as the school and the effective (view-as) role.
 */
export function usePendingRegistrationsCount(opts: {
  enabled: boolean
  schoolId: string | null | undefined
  effectiveRole: string
}): number {
  const { enabled, schoolId, effectiveRole } = opts
  const active = enabled && !!schoolId
  const { data } = useQuery({
    queryKey: [...PENDING_REGISTRATIONS_BADGE_KEY, schoolId, effectiveRole, getSessionScope()],
    queryFn: () =>
      http.get<unknown[]>('/registrations', { schoolId: schoolId as string, status: 'pending' })
        .then(d => (Array.isArray(d) ? d.length : 0))
        .catch(() => 0),
    enabled: active,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  })
  return active ? (data ?? 0) : 0
}
