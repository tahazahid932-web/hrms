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
 * - props: `groups` (the resolved navigation) links a section to the screen that can act on it;
 *   `selection` is the ordered list of section keys this dashboard asks for (all seven when omitted);
 *   `view` is `list` (a stacked reading with every row) or `tiles` (one KPI card per section, the
 *   first row as the headline); `loader` defaults to the API function so a test can drive the states.
 * - three states, all of them stated: reading, failed (with a retry that the failure's own
 *   `retryable` decides), and read. Nothing renders a number before the server sends one.
 * - a section the server included is a value; a section it omitted is one line saying why. The two
 *   are never merged, because "0 pending approvals" and "you may not see the queue" are different
 *   facts and a dashboard that confuses them is worse than an empty one.
 * - the panel is role-aware only through the server and this page's selection: which sections arrive
 *   is decided there, which of the arriving ones this page wants is decided here, and neither invents
 *   a number.
 * - a section this client does not recognise is dropped, not printed.
 */
const STATUS = Object.freeze({ LOADING: 'loading', READY: 'ready', ERROR: 'error' })

function TileBody({ block }) {
  const [headline, ...rest] = block.rows
  const value =
    block.href === null ? (
      <span className="summary-tile__value">{headline.value}</span>
    ) : (
      <Link className="summary-tile__value" to={block.href}>
        {headline.value}
      </Link>
    )

  return (
    <article className="summary-tile" key={block.key}>
      <h4 className="summary-tile__title">
        {block.label}
        {block.note === null ? null : <span className="summary-tile__note">{block.note}</span>}
      </h4>
      {value}
      <p className="summary-tile__label">{headline.label}</p>
      {rest.length === 0 ? null : (
        <dl className="summary-tile__facts">
          {rest.map((row) => (
            <div className="summary-tile__fact" key={row.key}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="summary-tile__source">{block.source}</p>
    </article>
  )
}

function ListBody({ blocks }) {
  return (
    <div className="summary-sections">
      {blocks.map((block) => (
        <section className="summary-section" key={block.key}>
          {block.rows.length > 1 || block.note !== null ? (
            <h4 className="summary-section__title">
              {block.label}
              {block.note === null ? null : (
                <span className="summary-section__note">{block.note}</span>
              )}
            </h4>
          ) : null}

          <dl className="fact-list">
            {block.rows.map((row) => (
              <div className="fact-list__row" key={row.key}>
                <dt className="fact-list__label">{row.label}</dt>
                <dd className="fact-list__value">
                  {block.href === null ? row.value : <Link to={block.href}>{row.value}</Link>}
                  <span className="fact-list__source">{block.source}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

function SummaryPanel({ groups = [], selection = null, view = 'list', loader = fetchSummary }) {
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
    () => describeSummary(state.summary, { groups, selection }),
    [groups, selection, state.summary],
  )

  if (state.status === STATUS.LOADING) {
    return <LoadingState label="Reading your totals…" />
  }

  if (state.status === STATUS.ERROR) {
    return <ErrorState failure={state.failure} onRetry={reload} />
  }

  if (model.blocks.length === 0 && model.omissions.length === 0) {
    return (
      <EmptyState
        title="Nothing to total yet"
        description="The server reported no dashboard section this page could show. That is an answer, not an error."
        icon="reports"
      />
    )
  }

  return (
    <>
      {model.blocks.length > 0 ? (
        view === 'tiles' ? (
          <div className="summary-tiles">
            {model.blocks.map((block) => (
              <TileBody block={block} key={block.key} />
            ))}
          </div>
        ) : (
          <ListBody blocks={model.blocks} />
        )
      ) : (
        <p className="fact-list__empty">
          No totals are available for this page. The reason for each section is below.
        </p>
      )}

      {model.omissions.length > 0 ? (
        <ul className="summary-omissions">
          {model.omissions.map((group) => (
            <li className="summary-omissions__item" key={group.reason ?? 'unknown'}>
              <span className="summary-omissions__label">
                {group.sections.map((section) => section.label).join(' · ')}
              </span>
              <span className="summary-omissions__reason">{group.explanation}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="dashboard-panel__read-at">
        {model.counts.available} of {model.counts.reported} sections available to your roles
        {model.generatedAt === null ? '' : ` · read at ${formatInstant(model.generatedAt)}`}
      </p>
    </>
  )
}

export default SummaryPanel
