import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { Modal } from '../modal'

describe('Modal accessible name', () => {
  it('uses ariaLabel when there is no title', () => {
    render(<Modal open onClose={vi.fn()} ariaLabel="Delete session"><p>x</p></Modal>)
    expect(screen.getByRole('dialog', { name: 'Delete session' })).toBeInTheDocument()
  })

  it('uses ariaLabelledBy to point at an existing heading', () => {
    render(<Modal open onClose={vi.fn()} ariaLabelledBy="h1"><h3 id="h1">Group picker</h3></Modal>)
    expect(screen.getByRole('dialog', { name: 'Group picker' })).toBeInTheDocument()
  })

  it('stacks above base modals when layer is raised', () => {
    render(<Modal open onClose={vi.fn()} ariaLabel="Photo" layer="raised"><p>x</p></Modal>)
    expect(screen.getByRole('dialog').parentElement).toHaveClass('z-60')
  })
})
