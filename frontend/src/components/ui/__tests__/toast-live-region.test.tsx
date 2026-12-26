import { describe, it, expect, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'

vi.mock('@/lib/use-language', () => ({ useLanguage: () => 'en' }))

import { ToastProvider, useToast } from '../toast'

function Fire({ type }: { type: 'success' | 'error' }) {
  const { toast } = useToast()
  return <button onClick={() => toast(type, 'Saved it')}>fire</button>
}

describe('toast live region semantics', () => {
  it('announces errors assertively (role=alert)', () => {
    render(<ToastProvider><Fire type="error" /></ToastProvider>)
    act(() => screen.getByText('fire').click())
    expect(screen.getByRole('alert')).toHaveTextContent('Saved it')
  })

  it('announces success politely (role=status), not as an alert', () => {
    render(<ToastProvider><Fire type="success" /></ToastProvider>)
    act(() => screen.getByText('fire').click())
    expect(screen.getByRole('status')).toHaveTextContent('Saved it')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
