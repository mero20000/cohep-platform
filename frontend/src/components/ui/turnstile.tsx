'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * Cloudflare Turnstile captcha widget.
 *
 * Renders only when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set, so forms keep working in local
 * development without it. Use `isTurnstileEnabled` to decide whether a token must be waited for.
 *
 * The api.js script is added from here at runtime. Under our nonce-based `strict-dynamic` CSP a
 * script inserted by an already-trusted script is allowed, so no nonce has to be threaded through.
 * The CSP in middleware.ts also allows challenges.cloudflare.com for the widget's iframe and calls.
 *
 * `onToken` receives the token, or '' once it expires or the challenge errors. Tokens are
 * single-use: bump `resetKey` after a failed submit to get a fresh challenge.
 */

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

export const isTurnstileEnabled = Boolean(SITE_KEY)

interface TurnstileApi {
  render: (el: HTMLElement, options: Record<string, unknown>) => string
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null

function injectScript(): Promise<TurnstileApi> {
  return new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_SRC
    script.async = true
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')))
    script.onerror = () => {
      script.remove()
      reject(new Error('turnstile failed to load'))
    }
    document.head.appendChild(script)
  })
}

/**
 * Loads api.js, retrying a few times. A visitor whose browser still has an older service worker
 * can have the first attempts blocked until the updated worker takes over (a few seconds), so a
 * single failure must not leave the form permanently stuck.
 */
function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'))
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (!scriptPromise) {
    scriptPromise = (async () => {
      const delays = [0, 2000, 3000, 4000]
      let lastError: unknown
      for (const delay of delays) {
        if (delay) await new Promise((r) => setTimeout(r, delay))
        try {
          return await injectScript()
        } catch (err) {
          lastError = err
        }
      }
      scriptPromise = null
      throw lastError
    })()
  }
  return scriptPromise
}

interface TurnstileProps {
  onToken: (token: string) => void
  resetKey?: number
  language?: 'en' | 'ar'
}

export function Turnstile({ onToken, resetKey = 0, language = 'en' }: TurnstileProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  // Keep the latest callback without re-rendering the widget when the parent re-renders.
  const onTokenRef = useRef(onToken)
  useEffect(() => {
    onTokenRef.current = onToken
  }, [onToken])

  useEffect(() => {
    if (!SITE_KEY || !containerRef.current) return
    let widgetId: string | undefined
    let cancelled = false
    setFailed(false)
    onTokenRef.current('')

    loadTurnstile()
      .then((api) => {
        if (cancelled || !containerRef.current) return
        widgetId = api.render(containerRef.current, {
          sitekey: SITE_KEY,
          theme: 'light',
          language,
          callback: (token: string) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(''),
          'error-callback': () => onTokenRef.current(''),
        })
      })
      .catch(() => {
        onTokenRef.current('')
        if (!cancelled) setFailed(true)
      })

    return () => {
      cancelled = true
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId)
    }
  }, [resetKey, language])

  if (!SITE_KEY) return null
  return (
    <div>
      <div ref={containerRef} className="flex justify-center" data-testid="turnstile" />
      {failed && (
        <p role="alert" className="mt-2 text-center text-xs text-red-600">
          {language === 'ar' ? 'تعذّر تحميل التحقق الأمني. ' : 'The security check could not load. '}
          <button type="button" onClick={() => window.location.reload()} className="font-semibold underline">
            {language === 'ar' ? 'أعد تحميل الصفحة' : 'Reload the page'}
          </button>
        </p>
      )}
    </div>
  )
}
