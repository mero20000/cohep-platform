/**
 * Post-login return paths. A session that expires mid-task sends the user to /auth/login?next=<where they were>;
 * after signing in they go back there. Only same-origin /dashboard and /portal paths are honoured, so the
 * parameter can't be turned into an open redirect.
 */
const ALLOWED = /^\/(dashboard|portal)(?:[/?#]|$)/

export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f]/.test(raw)) return null
  return ALLOWED.test(raw) ? raw : null
}

/** '/auth/login' plus a ?next= for the page the user is on, when it is one we'd return to. */
export function loginUrlWithNext(pathname: string, search = ''): string {
  const here = `${pathname}${search}`
  const next = safeNextPath(here)
  return next ? `/auth/login?next=${encodeURIComponent(next)}` : '/auth/login'
}
