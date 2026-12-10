import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function loadSw({ fetchImpl, cacheStore }: { fetchImpl: typeof fetch; cacheStore?: Map<string, Response> }) {
  const listeners = new Map<string, (event: any) => void>()
  const cache: any = {
    addAll: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockImplementation(async (req: Request, res: Response) => {
      cacheStore?.set(String(req.url), res)
    }),
  }
  const self: any = {
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(), matchAll: vi.fn().mockResolvedValue([]), openWindow: vi.fn() },
    location: { origin: 'https://app.example.com' },
    registration: { showNotification: vi.fn().mockResolvedValue(undefined) },
    navigator: { setAppBadge: vi.fn().mockResolvedValue(undefined) },
    addEventListener: (type: string, cb: any) => { listeners.set(type, cb) },
  }
  const caches: any = {
    open: vi.fn().mockResolvedValue(cache),
    match: vi.fn().mockImplementation(async (req: Request | string) => {
      return cacheStore?.get(typeof req === 'string' ? req : String(req.url))
    }),
    keys: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue(true),
  }
  const code = readFileSync(join(process.cwd(), 'public', 'sw.js'), 'utf-8')
  const fn = new Function('self', 'caches', 'fetch', 'clients', code)
  fn(self, caches, fetchImpl, self.clients)
  return { self, caches, cache, listeners }
}

function navigateRequest(url: string) {
  return { url, method: 'GET', mode: 'navigate' } as Request
}

function assetRequest(url: string) {
  return { url, method: 'GET', mode: 'no-cors' } as Request
}

function htmlResponse() {
  return { ok: true, type: 'basic', clone: () => htmlResponse() } as unknown as Response
}

describe('service worker fetch strategy (public/sw.js)', () => {
  let cacheStore: Map<string, Response>
  let fetchImpl: any

  beforeEach(() => {
    cacheStore = new Map()
    fetchImpl = vi.fn().mockResolvedValue(htmlResponse())
  })

  it('serves navigations network-first: network result is used even when a stale HTML shell is cached', async () => {
    const staleHtml = { ok: true, type: 'basic', clone: () => staleHtml } as unknown as Response
    cacheStore.set('https://app.example.com/', staleHtml)
    const networkHtml = { ok: true, type: 'basic', clone: () => networkHtml } as unknown as Response
    fetchImpl.mockResolvedValue(networkHtml)
    const { listeners } = loadSw({ fetchImpl, cacheStore })

    let response: unknown
    const event = { request: navigateRequest('https://app.example.com/'), respondWith: (p: unknown) => { response = p } }
    listeners.get('fetch')!(event)
    const result = await response

    expect(fetchImpl).toHaveBeenCalledWith(event.request)
    expect(result).toBe(networkHtml)
  })

  it('leaves cross-origin requests (Cloudflare Turnstile, fonts) to the network', () => {
    // Re-fetching them from the worker would subject them to the worker's own CSP, which is frozen
    // at install time and blocked the Turnstile script for visitors who already had the worker.
    const { listeners } = loadSw({ fetchImpl, cacheStore })
    for (const url of [
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
      'https://fonts.googleapis.com/css2?family=Inter',
    ]) {
      const respondWith = vi.fn()
      listeners.get('fetch')!({ request: assetRequest(url), respondWith })
      expect(respondWith).not.toHaveBeenCalled()
    }
    const respondWith = vi.fn()
    listeners.get('fetch')!({ request: assetRequest('https://app.example.com/_next/static/app.js'), respondWith })
    expect(respondWith).toHaveBeenCalled()
  })

  it('serves navigations from cache only when the network is unavailable (offline fallback)', async () => {
    fetchImpl.mockRejectedValue(new TypeError('Failed to fetch'))
    const cachedHtml = htmlResponse()
    cacheStore.set('https://app.example.com/', cachedHtml)
    const { listeners } = loadSw({ fetchImpl, cacheStore })

    let response: unknown
    const event = { request: navigateRequest('https://app.example.com/'), respondWith: (p: unknown) => { response = p } }
    listeners.get('fetch')!(event)
    const result = await response

    expect(result).toBe(cachedHtml)
  })

  it('shows the static offline page when offline and the route was never cached', async () => {
    fetchImpl.mockRejectedValue(new TypeError('Failed to fetch'))
    const offlinePage = htmlResponse()
    cacheStore.set('/offline.html', offlinePage)
    const { listeners } = loadSw({ fetchImpl, cacheStore })

    let response: unknown
    const event = { request: navigateRequest('https://app.example.com/dashboard/never-visited'), respondWith: (p: unknown) => { response = p } }
    listeners.get('fetch')!(event)

    expect(await response).toBe(offlinePage)
  })

  it('precaches the offline page on install', async () => {
    const { listeners, cache } = loadSw({ fetchImpl, cacheStore })
    let work: unknown
    listeners.get('install')!({ waitUntil: (p: unknown) => { work = p } })
    await work
    expect(cache.addAll).toHaveBeenCalledWith(expect.arrayContaining(['/offline.html']))
  })

  it('serves content-hashed /_next/static assets cache-first with no revalidation fetch', async () => {
    const cachedAsset = htmlResponse()
    cacheStore.set('https://app.example.com/_next/static/chunks/1954.js', cachedAsset)
    const { listeners, cache } = loadSw({ fetchImpl, cacheStore })

    let response: unknown
    const event = { request: assetRequest('https://app.example.com/_next/static/chunks/1954.js'), respondWith: (p: unknown) => { response = p } }
    listeners.get('fetch')!(event)
    const result = await response

    expect(result).toBe(cachedAsset)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('fetches and caches an uncached /_next/static asset', async () => {
    const networkAsset = htmlResponse()
    fetchImpl.mockResolvedValue(networkAsset)
    const { listeners, caches } = loadSw({ fetchImpl, cacheStore })

    let response: unknown
    const event = { request: assetRequest('https://app.example.com/_next/static/chunks/new.js'), respondWith: (p: unknown) => { response = p } }
    listeners.get('fetch')!(event)
    const result = await response
    await new Promise((r) => setTimeout(r, 0))

    expect(result).toBe(networkAsset)
    expect(fetchImpl).toHaveBeenCalledWith(event.request)
    expect(caches.open).toHaveBeenCalledWith('cohep-v11')
    expect(cacheStore.has('https://app.example.com/_next/static/chunks/new.js')).toBe(true)
  })

  it('does not cache an opaque or failed /_next/static response', async () => {
    fetchImpl.mockResolvedValue({ ok: false, type: 'basic', clone: () => { throw new Error('no clone') } })
    const { listeners, cache } = loadSw({ fetchImpl, cacheStore })

    let response: unknown
    listeners.get('fetch')!({ request: assetRequest('https://app.example.com/_next/static/chunks/missing.js'), respondWith: (p: unknown) => { response = p } })
    await response
    await new Promise((r) => setTimeout(r, 0))

    expect(cache.put).not.toHaveBeenCalled()
  })

  it('keeps stale-while-revalidate for unhashed public assets: cached copy served, network refreshes it', async () => {
    const cachedFont = htmlResponse()
    const url = 'https://app.example.com/fonts/Hazzat.ttf'
    cacheStore.set(url, cachedFont)
    const networkFont = htmlResponse()
    fetchImpl.mockResolvedValue(networkFont)
    const { listeners } = loadSw({ fetchImpl, cacheStore })

    let response: unknown
    const event = { request: assetRequest(url), respondWith: (p: unknown) => { response = p } }
    listeners.get('fetch')!(event)
    const result = await response
    await new Promise((r) => setTimeout(r, 0))

    expect(result).toBe(cachedFont)
    expect(fetchImpl).toHaveBeenCalledWith(event.request)
    expect(cacheStore.get(url)).not.toBe(cachedFont)
  })

  it.each([
    'https://app.example.com/manifest.json',
    'https://app.example.com/offline.html',
    'https://app.example.com/cohep-logo.png',
    'https://app.example.com/icons/icon-192x192.png',
  ])('still intercepts unhashed public asset %s', (url) => {
    const { listeners } = loadSw({ fetchImpl, cacheStore })
    const respondWith = vi.fn()
    listeners.get('fetch')!({ request: assetRequest(url), respondWith })
    expect(respondWith).toHaveBeenCalled()
  })

  it.each([
    'https://app.example.com/dashboard/attendance/mark?_rsc=abc',
    'https://app.example.com/dashboard?_rsc=1x2y',
    'https://app.example.com/some-route-handler',
  ])('leaves RSC flight and other non-asset requests to the network (%s)', (url) => {
    const cached = htmlResponse()
    cacheStore.set(url, cached)
    const { listeners } = loadSw({ fetchImpl, cacheStore })
    const respondWith = vi.fn()
    listeners.get('fetch')!({ request: { url, method: 'GET', mode: 'cors' } as Request, respondWith })
    expect(respondWith).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('precaches the notification icon but not the 512px install icons, under cohep-v11', async () => {
    const { listeners, cache, caches } = loadSw({ fetchImpl, cacheStore })
    let work: unknown
    listeners.get('install')!({ waitUntil: (p: unknown) => { work = p } })
    await work
    expect(caches.open).toHaveBeenCalledWith('cohep-v11')
    const list = cache.addAll.mock.calls[0][0] as string[]
    expect(list).toEqual([
      '/',
      '/manifest.json',
      '/offline.html',
      '/icons/icon-192x192.png',
      '/icons/apple-touch-icon.png',
      '/cohep-logo.png',
    ])
    expect(list).not.toContain('/icons/icon-512x512.png')
    expect(list).not.toContain('/icons/icon-maskable-512.png')
  })

  it('deletes caches from earlier versions on activate', async () => {
    const { listeners, caches } = loadSw({ fetchImpl, cacheStore })
    caches.keys.mockResolvedValue(['cohep-v10', 'cohep-v11'])
    let work: unknown
    listeners.get('activate')!({ waitUntil: (p: unknown) => { work = p } })
    await work
    expect(caches.delete).toHaveBeenCalledWith('cohep-v10')
    expect(caches.delete).not.toHaveBeenCalledWith('cohep-v11')
  })

  it.each(['/student-portal', '/student-portal/login', '/student-portal/abc-123'])(
    'never intercepts or caches the student portal (%s)',
    async (path) => {
      const { listeners } = loadSw({ fetchImpl, cacheStore })
      const respondWith = vi.fn()
      listeners.get('fetch')!({ request: navigateRequest('https://app.example.com' + path), respondWith })
      expect(respondWith).not.toHaveBeenCalled()
    },
  )

  it('ignores API requests (no respondWith)', async () => {
    const { listeners } = loadSw({ fetchImpl, cacheStore })
    const respondWith = vi.fn()
    const event = { request: navigateRequest('https://app.example.com/api/v1/users'), respondWith }
    listeners.get('fetch')!(event)
    expect(respondWith).not.toHaveBeenCalled()
  })
})

function pushEvent(payload: unknown) {
  const waits: Promise<unknown>[] = []
  return { event: { data: { json: () => payload }, waitUntil: (p: Promise<unknown>) => waits.push(p) }, done: () => Promise.all(waits) }
}

describe('service worker push (public/sw.js)', () => {
  const load = () => loadSw({ fetchImpl: vi.fn() as any })

  it('shows the notification and sets the app badge from the unread total', async () => {
    const { self, listeners } = load()
    const { event, done } = pushEvent({ title: 'Graded', body: 'Quiz marked', url: '/dashboard/assessments', unread: 4, tag: 'assessment' })
    listeners.get('push')!(event)
    await done()
    expect(self.registration.showNotification).toHaveBeenCalledWith('Graded', expect.objectContaining({
      body: 'Quiz marked', tag: 'assessment', data: { url: '/dashboard/assessments' },
    }))
    expect(self.navigator.setAppBadge).toHaveBeenCalledWith(4)
  })

  it('leaves the badge alone when the push carries no unread total', async () => {
    const { self, listeners } = load()
    const { event, done } = pushEvent({ title: 'Hi', body: '' })
    listeners.get('push')!(event)
    await done()
    expect(self.navigator.setAppBadge).not.toHaveBeenCalled()
  })

  it('still shows the notification where the Badging API is missing', async () => {
    const { self, listeners } = load()
    delete self.navigator.setAppBadge
    const { event, done } = pushEvent({ title: 'Hi', body: 'x', unread: 2 })
    listeners.get('push')!(event)
    await done()
    expect(self.registration.showNotification).toHaveBeenCalled()
  })

  it('falls back to a default notification on a malformed payload', async () => {
    const { self, listeners } = load()
    const waits: Promise<unknown>[] = []
    listeners.get('push')!({ data: { json: () => { throw new Error('bad json') } }, waitUntil: (p: Promise<unknown>) => waits.push(p) })
    await Promise.all(waits)
    expect(self.registration.showNotification).toHaveBeenCalledWith('COHEP', expect.any(Object))
  })

  it.each(['https://evil.example/phish', '//evil.example', 'javascript:alert(1)', undefined])(
    'never opens a non-local link (%s)', async (url) => {
      const { self, listeners } = load()
      const { event, done } = pushEvent({ title: 't', body: 'b', url })
      listeners.get('push')!(event)
      await done()
      expect(self.registration.showNotification.mock.calls[0][1].data.url).toBe('/dashboard')
    },
  )
})

describe('service worker notification click (public/sw.js)', () => {
  const click = async (url: string, windows: any[]) => {
    const { self, listeners } = loadSw({ fetchImpl: vi.fn() as any })
    self.clients.matchAll.mockResolvedValue(windows)
    const waits: Promise<unknown>[] = []
    const close = vi.fn()
    listeners.get('notificationclick')!({ notification: { close, data: { url } }, waitUntil: (p: Promise<unknown>) => waits.push(p) })
    await Promise.all(waits)
    return { self, close }
  }

  it('focuses a window that is already on the target page', async () => {
    const focus = vi.fn().mockResolvedValue(undefined)
    const { close } = await click('/dashboard/notifications', [{ url: 'https://app.example.com/dashboard/notifications', focus }])
    expect(close).toHaveBeenCalled()
    expect(focus).toHaveBeenCalled()
  })

  it('navigates an open app window instead of opening another tab', async () => {
    const focus = vi.fn()
    const navigate = vi.fn().mockResolvedValue({ focus })
    const { self } = await click('/dashboard/assessments', [{ url: 'https://app.example.com/dashboard', navigate, focus }])
    expect(navigate).toHaveBeenCalledWith('/dashboard/assessments')
    expect(self.clients.openWindow).not.toHaveBeenCalled()
  })

  it('opens a new window when the app is closed', async () => {
    const { self } = await click('/dashboard/assessments', [])
    expect(self.clients.openWindow).toHaveBeenCalledWith('/dashboard/assessments')
  })
})
