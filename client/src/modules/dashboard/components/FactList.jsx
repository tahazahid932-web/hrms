/**
 * A definition list of facts, each of which says where it came from when that is not obvious.
 *
 * Contract
 * - props: `rows` (`[{ label, value, source? }]`), `emptyLabel`.
 * - this is the dashboard's replacement for a stat card: no number appears unless the API returned
 *   it, so a "0" here always means the server said zero.
 */
function FactList({ rows = [], emptyLabel = 'Nothing recorded.' }) {
  if (rows.length === 0) {
    return <p className="fact-list__empty">{emptyLabel}</p>
  }

  return (
    <dl className="fact-list">
      {rows.map((row) => (
        <div className="fact-list__row" key={row.label}>
          <dt className="fact-list__label">{row.label}</dt>
          <dd className="fact-list__value">
            {row.value}
            {row.source ? <span className="fact-list__source">{row.source}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export default FactList
