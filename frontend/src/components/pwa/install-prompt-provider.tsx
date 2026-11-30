'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import InstallAppModal from '@/components/pwa/install-app-modal'
import { useInstallPrompt, recordVisit } from '@/lib/use-install-prompt'
import { isStudentPortalPath } from '@/lib/student-session'

/**
 * Public pages where a visitor is still deciding whether COHEP is for them
 * (landing, legal, sign-in/registration). A full-screen install modal here
 * interrupts the pitch and the sign-up flow, so the prompt waits until they
 * are inside the product.
 */
const PUBLIC_EXACT_PATHS = new Set(['/', '/privacy', '/terms'])
const PUBLIC_PATH_PREFIXES = ['/auth', '/register', '/reset-password']

export function isPublicMarketingPath(pathname: string | null): boolean {
  if (!pathname) return false
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true
  return PUBLIC_PATH_PREFIXES.some(p => pathname === p || pathname.startsWith(`${p}/`))
}

/**
 * Mounts once in the root layout. Counts visits, runs the eligibility
 * gates with a small grace delay (avoid interrupting first paint), and
 * renders InstallAppModal when all conditions pass.
 */
export default function InstallPromptProvider() {
  const pathname = usePathname()
  const hook = useInstallPrompt()
  const { surface, promptInstall, dismiss, markInstalled } = hook
  const shouldShow =
    hook.shouldShow && !isStudentPortalPath(pathname) && !isPublicMarketingPath(pathname)
  const [open, setOpen] = useState(false)

  // Count each session visit (spec gate: visited 3 pages / returned 2nd visit).
  useEffect(() => { recordVisit() }, [pathname])

  // Grace delay so the prompt never fights initial load; re-check when gates change.
  useEffect(() => {
    if (!shouldShow || open) return
    const timer = setTimeout(() => setOpen(true), 2500)
    return () => clearTimeout(timer)
  }, [shouldShow, open])

  // Don't remount over navigation while open.
  useEffect(() => { if (open && !shouldShow) setOpen(false) }, [shouldShow, open])

  if (!open || !surface) return null

  return (
    <InstallAppModal
      surface={surface}
      onPromptInstall={promptInstall}
      onDismiss={() => { dismiss(); setOpen(false) }}
      onInstalled={() => { markInstalled(); setOpen(false) }}
    />
  )
}
