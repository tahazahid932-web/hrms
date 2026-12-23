import { useCallback, useState } from 'react'
import { checkIn as checkInRequest, checkOut as checkOutRequest } from '../../api/attendance.js'
import { TODAY_STATE } from '../../ess/attendanceViewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import TextField from '../../components/ui/TextField.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import { statusTone } from './statusTone.js'

/**
 * Pieces shared by the three attendance screens.
 *
 * None of them decides anything: the status shown is the one the server returned, the buttons are
 * offered from the shape of today's record, and a refusal is displayed as the server worded it.
 */

/** A status badge. The label comes from the view model; an unknown code is shown as it arrived. */
export function StatusPill({ status, label }) {
  if (label === null || label === undefined) return null

  return (
    <Badge tone={statusTone(status)} dot>
      {label}
    </Badge>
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
    <div className="ess-punch">
      <div className="ess-punch__actions">
        <Button
          loading={punchIn.pending}
          disabled={disabled || busy || today.canCheckIn !== true}
          onClick={() => run(punchIn.run, 'Checked in. The time was recorded by the server.')}
        >
          Check in
        </Button>
        <Button
          variant="secondary"
          loading={punchOut.pending}
          disabled={disabled || busy || today.canCheckOut !== true}
          onClick={() => run(punchOut.run, 'Checked out. The time was recorded by the server.')}
        >
          Check out
        </Button>
      </div>

      {failure !== null ? (
        <InlineNotice tone="danger" attention>
          {failure.message}
        </InlineNotice>
      ) : null}

      {disabled ? (
        <InlineNotice tone="warning">
          Your employment has ended, so attendance cannot be recorded.
        </InlineNotice>
      ) : null}
    </div>
  )
}

const STATE_TONE = Object.freeze({
  [TODAY_STATE.CHECKED_IN]: 'info',
  [TODAY_STATE.CHECKED_OUT]: 'success',
  [TODAY_STATE.INCOMPLETE]: 'warning',
  [TODAY_STATE.ABSENT]: 'danger',
  [TODAY_STATE.HOLIDAY]: 'neutral',
  [TODAY_STATE.WEEKLY_OFF]: 'neutral',
  [TODAY_STATE.UNSCHEDULED]: 'neutral',
  [TODAY_STATE.NO_PLAN]: 'neutral',
  [TODAY_STATE.NOT_STARTED]: 'neutral',
})

/**
 * Today's card: the state, the times and the shift, then the buttons.
 *
 * @param {{ today: object, onDone: (message: string) => void, readOnly?: boolean, showActions?: boolean }} props
 */
export function TodayCard({ today, onDone, readOnly = false, showActions = true }) {
  const dateLine =
    [today.weekday, today.date].filter((part) => part !== null).join(' · ') ||
    'The business date is not available.'

  const facts = [
    { label: 'Check in', value: today.checkIn },
    { label: 'Check out', value: today.checkOut },
    { label: 'Worked', value: today.worked },
    { label: 'Shift', value: today.shiftName },
    { label: 'Shift window', value: today.shiftWindow },
    { label: 'Expected', value: today.expected },
    { label: 'Break', value: today.breakMinutes === null ? null : `${today.breakMinutes} min` },
  ].filter((fact) => fact.value !== null && fact.value !== undefined && fact.value !== '')

  return (
    <Card
      title="Today"
      description={dateLine}
      actions={<StatusPill status={today.state} label={today.statusLabel ?? null} />}
    >
      <InlineNotice tone={STATE_TONE[today.state] ?? 'neutral'}>{today.message}</InlineNotice>
      {facts.length > 0 ? <FactGrid rows={facts} columns={2} className="ess-punch__facts" /> : null}
      {showActions ? <PunchPanel today={today} onDone={onDone} disabled={readOnly} /> : null}
    </Card>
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
      className="ess-filter"
      onSubmit={(event) => {
        event.preventDefault()
        onApply({ from: draftFrom, to: draftTo })
      }}
    >
      <TextField
        label="From"
        type="date"
        value={draftFrom}
        max={draftTo === '' ? undefined : draftTo}
        onChange={(event) => setDraftFrom(event.target.value)}
        disabled={disabled}
        className="ess-filter__field"
      />
      <TextField
        label="To"
        type="date"
        value={draftTo}
        min={draftFrom === '' ? undefined : draftFrom}
        onChange={(event) => setDraftTo(event.target.value)}
        disabled={disabled}
        className="ess-filter__field"
      />
      <div className="ess-filter__submit">
        <Button type="submit" variant="secondary" disabled={disabled}>
          Apply
        </Button>
      </div>
    </form>
  )
}
