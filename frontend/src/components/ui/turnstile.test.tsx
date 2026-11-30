import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { Turnstile, isTurnstileEnabled } from './turnstile'

describe('Turnstile', () => {
  it('is inert and renders nothing when no site key is configured', () => {
    expect(isTurnstileEnabled).toBe(false)
    const { container } = render(<Turnstile onToken={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })
})
