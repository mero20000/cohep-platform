import type { MetadataRoute } from 'next'

const BASE_URL = 'https://cohep-platform.vercel.app'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // `/_next` is deliberately NOT disallowed: crawlers need the JS/CSS bundles
        // under /_next/static to render the page. Only app/auth areas are blocked.
        disallow: ['/dashboard', '/portal', '/student-portal', '/api'],
      },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
  }
}