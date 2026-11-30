'use client'

import { Button } from '@/components/ui/button'
import { ChunkErrorReloader } from '@/components/ui/chunk-error-reloader'
import { useLanguage } from '@/lib/use-language'

/** Shared bilingual error UI for dashboard route `error.tsx` files. Never shows error.message. */
export function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const ar = useLanguage() === 'ar'
  return (
    <div className="flex flex-col items-center justify-center py-20" dir={ar ? 'rtl' : 'ltr'}>
      <ChunkErrorReloader error={error} />
      <h2 className="text-lg font-semibold text-gray-900">{ar ? 'حدث خطأ ما' : 'Something went wrong'}</h2>
      <div className="mt-4 flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={reset}>
          {ar ? 'حاول مرة أخرى' : 'Try again'}
        </Button>
        <a href="/dashboard" className="inline-flex h-8 items-center rounded-md px-3 text-sm text-gray-600 hover:bg-gray-100">
          {ar ? 'الذهاب إلى لوحة التحكم' : 'Go to dashboard'}
        </a>
      </div>
    </div>
  )
}
