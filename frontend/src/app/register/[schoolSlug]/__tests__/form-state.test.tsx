import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/use-language', () => ({ useLanguage: () => 'en' }))
vi.mock('next/navigation', () => ({ useParams: () => ({ schoolSlug: 'niangelos-main' }) }))
vi.mock('next/image', () => ({
  default: ({ alt = '', ...rest }: Record<string, unknown>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt as string} {...rest} />
  ),
}))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

import RegisterPage from '../page'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ grades: [], school: { name: 'S' }, church: { name: 'C' } }) }))
})

describe('student registration, step 1 form state', () => {
  it('does not greet a pristine form with a missing-fields error box', () => {
    render(<RegisterPage />)
    expect(screen.queryByText(/Missing required fields/i)).not.toBeInTheDocument()
    expect(screen.getByText(/required fields? left/i)).toBeInTheDocument()
  })

  it('starts with no gender chosen instead of silently defaulting to male', () => {
    render(<RegisterPage />)
    const gender = screen.getByLabelText(/Gender/i) as HTMLSelectElement
    expect(gender.value).toBe('')
  })

  it('lists what is missing only after the user tries to continue', async () => {
    const user = userEvent.setup()
    render(<RegisterPage />)
    await user.click(screen.getByRole('button', { name: /Continue/i }))
    expect(await screen.findByText(/Missing required fields/i)).toBeInTheDocument()
    expect(screen.getByText('Gender')).toBeInTheDocument()
  })

  it('no longer shows a US-only MM/DD/YYYY format hint for the date picker', () => {
    render(<RegisterPage />)
    expect(screen.queryByText(/MM\/DD\/YYYY/)).not.toBeInTheDocument()
  })
})
