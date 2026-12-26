import type { ReactNode } from 'react'

interface AccessibleChartProps {
  /** One-sentence summary of what the chart shows. */
  label: string
  /** Column headers of the data table (first column is the category). */
  headers: string[]
  /** Table rows; null renders as an em dash. Values should already be formatted for the locale. */
  rows: Array<Array<string | number | null>>
  /** Sizing/layout classes for the wrapper around the chart. */
  className?: string
  children: ReactNode
}

/**
 * Gives an SVG chart a text alternative.
 *
 * The chart itself is exposed as a single image with a summary label, because
 * its internals (axes, bars, paths) are meaningless to assistive technology.
 * The same data is also provided as a visually hidden table so a screen-reader
 * user can read every value, not just the summary — hover tooltips are not
 * reachable from the keyboard.
 *
 * The table is a sibling of the image, not a child: children of role="img" are
 * presentational and would be hidden from assistive technology.
 */
export function AccessibleChart({ label, headers, rows, className, children }: AccessibleChartProps) {
  return (
    <div className={className}>
      <div role="img" aria-label={label} className="h-full w-full">{children}</div>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>{headers.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => j === 0
                ? <th key={j} scope="row">{c ?? '—'}</th>
                : <td key={j}>{c ?? '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
