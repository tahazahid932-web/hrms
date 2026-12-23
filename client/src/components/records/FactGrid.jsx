import { Link } from 'react-router-dom'

/**
 * Label/value rows for one record.
 *
 * Contract
 * - props: `rows` (`[{ label, value, to? }]` from a `describe*` function), `columns` (1 or 2),
 *   `className`.
 * - a definition list, because that is what this is: `<dl>` with a `<dt>` and a `<dd>` per row, which
 *   a screen reader announces as "Code: HQ" rather than as a table of loose text.
 * - a row with `to` renders its value as a link. The link text is the value, so "Engineering" is what
 *   gets announced and clicked, not "open".
 * - empty rows are not rendered at all — `describe*` already dropped them, and a dash printed for a
 *   value nobody set is a fact about the form rather than about the record.
 */
function FactGrid({ rows = [], columns = 2, className = '' }) {
  if (rows.length === 0) return null

  return (
    <dl className={`fact-grid fact-grid--${columns} ${className}`.trim()}>
      {rows.map((row) => (
        <div className="fact-grid__row" key={row.label}>
          <dt className="fact-grid__label">{row.label}</dt>
          <dd className="fact-grid__value">
            {row.to === undefined || row.to === null ? (
              row.value
            ) : (
              <Link className="u-link" to={row.to}>
                {row.value}
              </Link>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export default FactGrid
