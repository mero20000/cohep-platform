import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
// Next's own matcher compiler, so the test exercises the regex Next really builds.
import { getMiddlewareMatchers } from 'next/dist/build/analysis/get-page-static-info'
import { config, middleware } from './middleware'

const [matcher] = getMiddlewareMatchers(config.matcher, {} as never)
const re = new RegExp(matcher.regexp)
const runs = (path: string) => re.test(path)

describe('middleware matcher', () => {
  it.each([
    '/', '/dashboard', '/dashboard/briefing', '/student-portal/ABC123', '/login',
    // Service-worker script and offline page keep their CSP.
    '/sw.js', '/offline.html', '/manifest.json',
    // An SVG opened directly is a document, so it stays covered.
    '/grid.svg',
    // Metadata routes have no extension.
    '/icon', '/opengraph-image',
  ])('runs for %s', (path) => {
    expect(runs(path)).toBe(true)
  })

  it.each([
    '/fonts/Hazzat.ttf', '/fonts/CS-Avva-Shenouda.woff2', '/fonts/CS%20Avva%20Shenouda.ttf',
    '/icons/icon-192x192.png', '/icons/apple-touch-icon.png',
    '/screenshots/home.png', '/cohep-logo.png', '/favicon.ico',
    '/_next/static/chunks/main.js', '/_next/image',
  ])('skips static file %s', (path) => {
    expect(runs(path)).toBe(false)
  })
})

describe('middleware CSP', () => {
  const csp = () => middleware(new NextRequest('http://localhost/dashboard')).headers.get('Content-Security-Policy') ?? ''

  it('still sets a nonce-based CSP on documents', () => {
    expect(csp()).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/)
  })

  it('no longer allows the Google Fonts hosts (fonts are self-hosted)', () => {
    expect(csp()).not.toContain('fonts.googleapis.com')
    expect(csp()).not.toContain('fonts.gstatic.com')
    expect(csp()).toContain("font-src 'self' data:;")
  })
})
