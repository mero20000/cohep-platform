import { fileURLToPath } from 'url'
import { dirname } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

function parseUploadsUrl(value) {
  try { return value ? new URL(value) : null } catch { return null }
}

const uploadsUrl = parseUploadsUrl(process.env.NEXT_PUBLIC_UPLOADS_URL)
const apiUrl    = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'
const apiBase   = apiUrl.replace(/\/api\/?$/, '')

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: __dirname,
  // Vercel injects the commit SHA at build time — surfaced in Settings and
  // the boot log so reports identify the running bundle.
  env: {
    NEXT_PUBLIC_BUILD_SHA: process.env.VERCEL_GIT_COMMIT_SHA || 'dev',
  },

  // public/ files are unhashed, so Next serves them with max-age=0 (a 304 per
  // asset per document load). Give fonts/icons/logo a moderate max-age; no
  // `immutable`, because the file names are not versioned. sw.js,
  // manifest.json and offline.html are deliberately not covered so
  // service-worker and manifest updates still reach users immediately.
  async headers() {
    return [
      { source: '/fonts/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=604800' }] },
      { source: '/icons/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
      { source: '/cohep-logo.png', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
    ]
  },

  async rewrites() {
    if (process.env.NODE_ENV === 'production') return []
    return [
      { source: '/api/:path*',     destination: `${apiBase}/api/:path*` },
      { source: '/uploads/:path*', destination: `${apiBase}/uploads/:path*` },
    ]
  },

  images: {
    remotePatterns: [
      { protocol: 'http',  hostname: 'localhost', port: '3001' },
      // Render backend
      { protocol: 'https', hostname: '*.onrender.com' },
      // Cloudinary
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      // Cloudflare R2 public bucket (registration photos, recordings
      // thumbs). Without this, next/image answers 400 and every R2-hosted
      // picture renders as a broken spinner.
      { protocol: 'https', hostname: '*.r2.dev' },
      ...(uploadsUrl ? [{
        protocol: uploadsUrl.protocol.replace(':', ''),
        hostname: uploadsUrl.hostname,
        port:     uploadsUrl.port,
      }] : []),
    ],
  },
}

export default nextConfig
