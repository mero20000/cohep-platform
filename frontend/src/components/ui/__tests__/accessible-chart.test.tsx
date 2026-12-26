import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { AccessibleChart } from '../accessible-chart'

describe('AccessibleChart', () => {
  const props = {
    label: 'Students per level',
    headers: ['Level', 'Students'],
    rows: [['Level 1', 12], ['Level 2', null]] as Array<Array<string | number | null>>,
  }

  it('exposes the chart as a single labelled image', () => {
    render(<AccessibleChart {...props}><svg data-testid="chart" /></AccessibleChart>)
    const img = screen.getByRole('img', { name: 'Students per level' })
    expect(within(img).getByTestId('chart')).toBeInTheDocument()
  })

  it('provides every value as a real table with row and column headers', () => {
    render(<AccessibleChart {...props}><svg /></AccessibleChart>)
    const table = screen.getByRole('table', { name: 'Students per level' })
    expect(within(table).getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Level', 'Students'])
    expect(within(table).getByRole('rowheader', { name: 'Level 1' })).toBeInTheDocument()
    expect(within(table).getByRole('cell', { name: '12' })).toBeInTheDocument()
    // Missing values are announced as an em dash rather than an empty cell.
    expect(within(table).getByRole('cell', { name: '—' })).toBeInTheDocument()
  })

  it('keeps the table outside the image so it is not hidden as presentational', () => {
    render(<AccessibleChart {...props}><svg /></AccessibleChart>)
    const img = screen.getByRole('img')
    expect(within(img).queryByRole('table')).toBeNull()
  })
})
