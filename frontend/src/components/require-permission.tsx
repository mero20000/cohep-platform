'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ShieldAlert } from 'lucide-react'
import { type Permission } from '@/lib/permissions'
import { usePermission } from '@/lib/use-permission'
import { useLanguage } from '@/lib/use-language'

interface RequirePermissionProps {
  /** Allowed if the user holds ANY of these roles (same check the nav uses for `roles`). */
  roles?: readonly string[]
  /** Allowed if the active role has this permission (same check the nav uses for `perm`). */
  permission?: Permission
  children: ReactNode
}

/**
 * Presentation-only route guard. The backend remains the authority; this just
 * shows a clear "no access" page instead of a broken screen. When both `roles`
 * and `permission` are given, both must pass (mirrors the nav filter).
 */
export function RequirePermission({ roles, permission, children }: RequirePermissionProps) {
  const language = useLanguage()
  const { can } = usePermission()
  const [userRoles, setUserRoles] = useState<string[] | null>(null)

  useEffect(() => {
    try {
      const stored = localStorage.getItem('user')
      const parsed = stored ? JSON.parse(stored) : null
      setUserRoles(Array.isArray(parsed?.roles) ? parsed.roles : [])
    } catch {
      setUserRoles([])
    }
  }, [])

  // Role not read from localStorage yet: neutral skeleton, never flash "no access".
  if (userRoles === null) {
    return (
      <div data-testid="require-permission-skeleton" aria-busy="true" className="space-y-4">
        <div className="h-8 w-48 animate-pulse rounded bg-gray-200" />
        <div className="h-40 animate-pulse rounded-xl bg-gray-100" />
      </div>
    )
  }

  const rolesOk = !roles || userRoles.some((r) => roles.includes(r))
  const permOk = !permission || can(permission)
  if (rolesOk && permOk) return <>{children}</>

  const ar = language === 'ar'
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center" dir={ar ? 'rtl' : 'ltr'}>
      <div role="alert" className="max-w-sm rounded-xl border border-gray-200 bg-white p-8 shadow-xs">
        <ShieldAlert className="mx-auto h-10 w-10 text-gray-400" aria-hidden="true" />
        <h2 className="mt-4 text-lg font-semibold text-gray-900">
          {ar ? 'ليس لديك صلاحية الوصول إلى هذه الصفحة' : "You don't have access to this page"}
        </h2>
        <p className="mt-2 text-sm text-gray-500">
          {ar
            ? 'إذا كنت تعتقد أن هذا خطأ، تواصل مع مسؤول المدرسة.'
            : 'If you think this is a mistake, contact your school administrator.'}
        </p>
        <Link
          href="/dashboard"
          className="mt-5 inline-flex items-center rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          {ar ? 'العودة إلى لوحة التحكم' : 'Back to dashboard'}
        </Link>
      </div>
    </div>
  )
}
