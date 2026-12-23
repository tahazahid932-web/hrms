/**
 * What a correction asks to change, field by field.
 *
 * Two columns, "now" and "asked for", because a reviewer's question is never "what does the request
 * say" but "what would change". A field the request does not name is absent: a request for a check-in
 * time is not a request for a status, and a row showing an unchanged value would read as part of the
 * decision.
 */
function CorrectionChanges({ changes = [] }) {
  if (!Array.isArray(changes) || changes.length === 0) {
    return <p className="att-changes__empty">This request names no change.</p>
  }

  return (
    <dl className="att-changes">
      {changes.map((change) => (
        <div className="att-changes__row" key={change.field}>
          <dt className="att-changes__field">{change.field}</dt>
          <dd className="att-changes__values">
            <span className="att-changes__from">{change.from}</span>
            <span className="att-changes__arrow" aria-hidden="true">
              →
            </span>
            <span className="att-changes__to">{change.to}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

export default CorrectionChanges
