import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

/**
 * Builds a strict, nonce-based Content-Security-Policy.
 *
 * - `nonce-…` + `strict-dynamic`: only scripts rendered by Next (which applies
 *   the nonce automatically) and our own nonce'd inline scripts execute. Any
 *   injected <script> without the nonce is blocked.
 * - `style-src 'unsafe-inline'`: required for Tailwind/Next runtime styles.
 * - `connect-src` allows the NestJS backend API host.
 * - Dev adds `unsafe-eval` for React refresh/HMR.
 */
function buildCsp(nonce: string): string {
  const dev = process.env.NODE_ENV !== 'production'
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com${dev ? " 'unsafe-eval'" : ''}`,
    // Next.js injects inline <style> tags; per-style hashes are impractical.
    // Fonts are self-hosted (next/font + /public/fonts), so no Google Fonts hosts.
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob: https:`,
    `media-src 'self' https: blob:`,
    `font-src 'self' data:`,
    `connect-src 'self' https://niangelos-backend.onrender.com https://*.r2.dev https://res.cloudinary.com https://challenges.cloudflare.com${dev ? ' http://localhost:3001' : ''}`,
    // Cloudflare Turnstile renders its challenge in an iframe.
    `frame-src https://challenges.cloudflare.com`,
    `worker-src 'self' blob:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `frame-ancestors 'none'`,
  ].join('; ')
}

export function middleware(request: NextRequest) {
  // Fresh, unguessable nonce per document request.
  const nonce = btoa(crypto.randomUUID())
  const csp = buildCsp(nonce)

  // Setting the CSP on the REQUEST headers lets Next.js automatically apply
  // the same nonce to its own bootstrap <script> tags.
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  // Lets the root layout vary PWA tags by route (the student portal is not installable).
  requestHeaders.set('x-pathname', request.nextUrl.pathname)
  requestHeaders.set('Content-Security-Policy', csp)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', csp)
  return response

  /* Note: route auth remains enforced client-side via API 401 responses;
     this middleware previously only passed requests through. */
}

// Static public files (fonts, icons, screenshots, raster images) need no
// nonce/CSP, so skip the middleware for them. svg stays matched (an SVG opened
// directly is a document), as do sw.js, offline.html and manifest.json.
// Do not add page routes under /fonts/, /icons/ or /screenshots/.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|fonts/|icons/|screenshots/|.*\\.(?:png|jpg|jpeg|webp|ico|ttf|woff2?)$).*)'],
}
