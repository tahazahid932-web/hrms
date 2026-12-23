import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import EmptyState from '../../../components/ui/EmptyState.jsx'
import ErrorState from '../../../components/ui/ErrorState.jsx'
import LoadingState from '../../../components/ui/LoadingState.jsx'
import { fetchSummary } from '../../../api/dashboard.js'
import { describeFailure } from '../../../lib/errors.js'
import { formatInstant } from '../../../lib/format.js'
import { describeSummary } from '../viewModel.js'

/**
 * The live totals panel.
 *
 * Contract
 * - props: `groups` (the resolved navigation), used only to link a total to the screen that can act
 *   on it, and `loader` (defaults to the API function, so a test can drive the states directly).
 * - three states, all of them stated: reading, failed (with a retry that the failure's own
 *   `retryable` decides), and read. Nothing renders a number before the server sends one.
 * - a section the server included is a value; a section it omitted is one line saying why. The two
 *   are never merged, because "0 pending approvals" and "you may not see the queue" are different
 *   facts and a dashboard that confuses them is worse than an empty one.
 * - a section this client does not recognise is dropped, not printed.
 */
const STATUS = Object.freeze({ LOADING: 'loading', READY: 'ready', ERROR: 'error' })

function SummaryPanel({ groups = [], loader = fetchSummary }) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState({ status: STATUS.LOADING, summary: null, failure: null })

  const reload = useCallback(() => {
    setState({ status: STATUS.LOADING, summary: null, failure: null })
    setAttempt((current) => current + 1)
  }, [])

  useEffect(() => {
    let active = true

    loader()
      .then((summary) => {
        if (active) setState({ status: STATUS.READY, summary, failure: null })
      })
      .catch((error) => {
        if (!active) return
        if (error?.status === 401) return
        setState({ status: STATUS.ERROR, summary: null, failure: describeFailure(error) })
      })

    return () => {
      active = false
    }
  }, [attempt, loader])

  const model = useMemo(
    () => describeSummary(state.summary, { groups }),
    [groups, state.summary],
  )

  if (state.status === STATUS.LOADING) {
    return <LoadingState label="Reading your totals…" />
  }

  if (state.status === STATUS.ERROR) {
    return <ErrorState failure={state.failure} onRetry={reload} />
  }

  if (model.rows.length === 0 && model.omitted.length === 0) {
    return (
      <EmptyState
        title="Nothing to total yet"
        description="The server reported no dashboard sections for this account. That is an answer, not an error."
        icon="reports"
      />
    )
  }

  return (
    <>
      {model.rows.length > 0 ? (
        <dl className="fact-list">
          {model.rows.map((row) => (
            <div className="fact-list__row" key={row.key}>
              <dt className="fact-list__label">{row.label}</dt>
              <dd className="fact-list__value">
                {row.href === null ? (
                  row.value
                ) : (
                  <Link to={row.href}>{row.value}</Link>
                )}
                <span className="fact-list__source">{row.source}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="fact-list__empty">
          No totals are available for this account. The reason for each section is below.
        </p>
      )}

      {model.omitted.length > 0 ? (
        <ul className="summary-omissions">
          {model.omitted.map((section) => (
            <li className="summary-omissions__item" key={section.key}>
              <span className="summary-omissions__label">{section.label}</span>
              <span className="summary-omissions__reason">{section.explanation}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {model.generatedAt === null ? null : (
        <p className="dashboard-panel__read-at">Read at {formatInstant(model.generatedAt)}</p>
      )}
    </>
  )
}

export default SummaryPanel
