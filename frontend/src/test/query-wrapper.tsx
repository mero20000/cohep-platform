import React from 'react'
import { render, type RenderOptions } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/** A fresh client per test: no retries, no cache shared between tests. */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
}

export function createQueryWrapper(client: QueryClient = createTestQueryClient()) {
  return function QueryWrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

/** `render` wrapped in a QueryClientProvider, for components that use react-query. */
export function renderWithQuery(ui: React.ReactElement, options?: Omit<RenderOptions, 'wrapper'> & { client?: QueryClient }) {
  const { client, ...rest } = options ?? {}
  return render(ui, { wrapper: createQueryWrapper(client), ...rest })
}
