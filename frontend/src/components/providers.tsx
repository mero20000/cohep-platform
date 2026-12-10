'use client'

import { useState, useEffect } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LogtoProvider, type LogtoConfig } from '@logto/react'
import { ToastProvider } from './ui/toast'
import { startAnalytics, endAnalytics } from '@/lib/analytics'
import { BUILD_SHA } from '@/lib/build-info'
import { registerSessionQueryClient } from '@/lib/session-scope'

const logtoConfig: LogtoConfig = {
  endpoint: process.env.NEXT_PUBLIC_LOGTO_ENDPOINT || 'https://your-tenant.logto.app',
  appId: process.env.NEXT_PUBLIC_LOGTO_APP_ID || 'your-app-id',
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30 * 1000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  }))

  // Lets logout/login (plain callbacks, some outside a QueryClientProvider in tests) drop the
  // previous session's cache. Registered during render so it is in place before any effect.
  registerSessionQueryClient(queryClient)

  useEffect(() => {
     
    console.info(`[COHEP build ${BUILD_SHA}]`)
    startAnalytics()
    const onHide = () => endAnalytics()
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') endAnalytics()
    })
    return () => {
      endAnalytics()
      window.removeEventListener('pagehide', onHide)
    }
  }, [])

  return (
    <LogtoProvider config={logtoConfig}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    </LogtoProvider>
  )
}
