'use client'
import { useQuery } from '@tanstack/react-query'
import { getSchoolId } from './school'
import { http } from './http-client'
import { useActiveRole } from './use-active-role'
import { getSessionScope } from './session-scope'

/** Prefix of every pending-review badge query. Invalidate it after a mark/accept/reset/return. */
export const PENDING_REVIEW_BADGE_KEY = ['badge', 'pending-review'] as const

/**
 * Submissions awaiting the caller's marking (backend scopes by role). 0 when disabled or on error.
 *
 * Cached with react-query so the dashboard shell and the assessments page share one request,
 * and sidebar navigation no longer refetches it. The backend scopes the count per user (the
 * marker's assignments), so the key carries the signed-in user as well as the school and the
 * effective (view-as) role: changing any of them never shows another scope's count.
 */
export function usePendingReviewCount(enabled: boolean): number {
  const { effectiveRole, ready } = useActiveRole()
  const schoolId = getSchoolId()
  const { data } = useQuery({
    queryKey: [...PENDING_REVIEW_BADGE_KEY, schoolId, effectiveRole, getSessionScope()],
    queryFn: () =>
      http.get<{ count: number }>('/assessments/pending-review/count', { schoolId })
        .then(d => d?.count ?? 0)
        .catch(() => 0),
    enabled: enabled && ready,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  })
  return enabled ? (data ?? 0) : 0
}
