import { useCallback, useState } from 'react'
import { checkIn as checkInRequest, checkOut as checkOutRequest } from '../../api/attendance.js'
import { TODAY_STATE } from '../../ess/attendanceViewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'

/**
 * Pieces shared by the three attendance screens.
 *
 * None of them decides anything: the status shown is the one the server returned, the buttons are
 * offered from the shape of today's record, and a refusal is displayed as the server worded it.
 */

/** A status pill. The label comes from the view model; an unknown code is shown as it arrived. */
export function StatusPill({ status, label }) {
  if (label === null || label === undefined) return null

  return <span className={`status-pill status-pill--${String(status ?? 'unknown').toLowerCase()}`}>{label}</span>
}

/** One label/value pair, used by the small summaries above the tables. */
export function Fact({ label, value }) {
  if (value === null || value === undefined || value === '') return null

  return (
    <div className="att-fact">
      <span className="att-fact__label">{label}</span>
      <span className="att-fact__value">{value}</span>
    </div>
  )
}

/**
 * Check in / check out.
 *
 * The request carries no body and no identifier: the server stamps the time and resolves the
 * employee from the session. `onDone` receives the confirmation and reloads the day, so the screen
 * shows what the server now holds rather than what the client hoped it would — and the message
 * lives one level up, where the reload does not unmount it.
 *
 * @param {{ today: object, onDone: (message: string) => void, disabled?: boolean }} props
 */
export function PunchPanel({ today, onDone, disabled = false }) {
  const punchIn = useEssAction(checkInRequest)
  const punchOut = useEssAction(checkOutRequest)

  const busy = punchIn.pending || punchOut.pending
  const failure = punchIn.failure ?? punchOut.failure

  const run = useCallback(
    async (action, message) => {
      const result = await action()
      // A null result is a refusal: the panel keeps its place and shows the server's reason.
      if (result === null) return

      onDone(message)
    },
    [onDone],
  )

  return (
    <div className="att-punch">
      <div className="att-punch__actions">
        <button
          type="button"
          className="ess-action ess-action--primary"
          disabled={disabled || busy || today.canCheckIn !== true}
          aria-busy={punchIn.pending}
          onClick={() => run(punchIn.run, 'Checked in. The time was recorded by the server.')}
        >
          {punchIn.pending ? 'Checking in…' : 'Check in'}
        </button>
        <button
          type="button"
          className="ess-action"
          disabled={disabled || busy || today.canCheckOut !== true}
          aria-busy={punchOut.pending}
          onClick={() => run(punchOut.run, 'Checked out. The time was recorded by the server.')}
        >
          {punchOut.pending ? 'Checking out…' : 'Check out'}
        </button>
      </div>

      {failure !== null ? (
        <p className="att-message att-message--error" role="alert">
          {failure.message}
        </p>
      ) : null}

      {disabled ? (
        <p className="att-message">Your employment has ended, so attendance cannot be recorded.</p>
      ) : null}
    </div>
  )
}

const STATE_TONE = Object.freeze({
  [TODAY_STATE.CHECKED_IN]: 'active',
  [TODAY_STATE.CHECKED_OUT]: 'done',
  [TODAY_STATE.INCOMPLETE]: 'warn',
  [TODAY_STATE.ABSENT]: 'warn',
  [TODAY_STATE.HOLIDAY]: 'rest',
  [TODAY_STATE.WEEKLY_OFF]: 'rest',
})

/**
 * Today's card: the state, the times and the shift, then the buttons.
 *
 * @param {{ today: object, onDone: (message: string) => void, readOnly?: boolean, showActions?: boolean }} props
 */
export function TodayCard({ today, onDone, readOnly = false, showActions = true }) {
  return (
    <section className="panel att-today" aria-labelledby="att-today-heading">
      <header className="att-today__header">
        <div>
          <h2 className="panel__title" id="att-today-heading">
            Today
          </h2>
          <p className="panel__text">
            {[today.weekday, today.date].filter((part) => part !== null).join(' · ') ||
              'The business date is not available.'}
          </p>
        </div>
        <StatusPill status={today.state} label={today.statusLabel ?? null} />
      </header>

      <p className={`att-state att-state--${STATE_TONE[today.state] ?? 'neutral'}`}>{today.message}</p>

      <div className="att-facts">
        <Fact label="Check in" value={today.checkIn} />
        <Fact label="Check out" value={today.checkOut} />
        <Fact label="Worked" value={today.worked} />
        <Fact label="Shift" value={today.shiftName} />
        <Fact label="Shift window" value={today.shiftWindow} />
        <Fact label="Expected" value={today.expected} />
        <Fact label="Break" value={today.breakMinutes === null ? null : `${today.breakMinutes} min`} />
      </div>

      {showActions ? <PunchPanel today={today} onDone={onDone} disabled={readOnly} /> : null}
    </section>
  )
}

/**
 * The date-range filter. Both ends are optional; the server applies its own default window and
 * refuses a range longer than it allows, and that refusal is shown where the form is.
 */
export function RangeFilter({ from, to, onApply, disabled = false }) {
  const [draftFrom, setDraftFrom] = useState(from ?? '')
  const [draftTo, setDraftTo] = useState(to ?? '')

  return (
    <form
      className="att-filter"
      onSubmit={(event) => {
        event.preventDefault()
        onApply({ from: draftFrom, to: draftTo })
      }}
    >
      <div className="att-filter__field">
        <label htmlFor="att-from">From</label>
        <input
          id="att-from"
          type="date"
          value={draftFrom}
          max={draftTo === '' ? undefined : draftTo}
          onChange={(event) => setDraftFrom(event.target.value)}
          disabled={disabled}
        />
      </div>
      <div className="att-filter__field">
        <label htmlFor="att-to">To</label>
        <input
          id="att-to"
          type="date"
          value={draftTo}
          min={draftFrom === '' ? undefined : draftFrom}
          onChange={(event) => setDraftTo(event.target.value)}
          disabled={disabled}
        />
      </div>
      <button type="submit" className="ess-action" disabled={disabled}>
        Apply
      </button>
    </form>
  )
}
