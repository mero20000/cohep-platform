import { describe, it, expect } from 'vitest'
import { safeNextPath, loginUrlWithNext } from '../safe-next'

describe('safeNextPath', () => {
  it('accepts dashboard and portal paths, with query strings', () => {
    expect(safeNextPath('/dashboard/attendance/mark?sessionId=abc')).toBe('/dashboard/attendance/mark?sessionId=abc')
    expect(safeNextPath('/dashboard')).toBe('/dashboard')
    expect(safeNextPath('/portal/children/1')).toBe('/portal/children/1')
  })
  it('rejects open-redirect shapes and unrelated paths', () => {
    for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', '/dashboardx', '/auth/login', '/student-portal/abc', '', null, undefined, '/dashboard\n/x'])
      expect(safeNextPath(bad as any)).toBeNull()
  })
})

describe('loginUrlWithNext', () => {
  it('keeps the current page so work resumes after sign-in', () => {
    expect(loginUrlWithNext('/dashboard/attendance/mark', '?sessionId=abc')).toBe('/auth/login?next=%2Fdashboard%2Fattendance%2Fmark%3FsessionId%3Dabc')
  })
  it('falls back to a plain login URL elsewhere', () => {
    expect(loginUrlWithNext('/auth/login', '')).toBe('/auth/login')
    expect(loginUrlWithNext('/', '')).toBe('/auth/login')
  })
})
