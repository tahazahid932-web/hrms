import { WEEK } from '../viewModel.js'

/**
 * A weekly pattern, as seven cells.
 *
 * Contract
 * - props: `grid` (the seven rows `describeScheduleDays` returns), `label` (the accessible name).
 * - a cell shows the weekday and the shift code that fills it, or "Off". A working day whose shift is
 *   inactive says "No shift" rather than the code: on that day the resolver finds no shift, so the day
 *   is not scheduled, and printing the code would promise work nobody expects.
 * - a list renders this instead of describing a pattern in a sentence. Seven short cells compare at a
 *   glance; "Mon–Fri 09:00–17:00, Saturday and Sunday off" does not survive a pattern with three
 *   different shifts.
 * - it is a list, not a table: there are no columns to align and no headers to sort.
 */
function WeekGrid({ grid = [], label = 'Weekly pattern' }) {
  return (
    <ul className="sch-week" aria-label={label}>
      {WEEK.map((day) => {
        const row = grid.find((entry) => entry.dayOfWeek === day.dayOfWeek)
        const working = row?.isWorkingDay === true && row?.unresolved !== true
        const originated = row?.isWorkingDay === true && row?.unresolved === true

        const text = working
          ? (row.shift?.code ?? row.shiftLabel ?? 'Working')
          : originated
            ? 'No shift'
            : 'Off'

        const title =
          row === undefined
            ? `${day.label}: off`
            : `${day.label}: ${
                working
                  ? `${row.shiftLabel ?? 'Working day'}${row.window === null ? '' : ` (${row.window})`}`
                  : originated
                    ? 'working day whose shift is missing or inactive, so it is not scheduled'
                    : 'off'
              }`

        return (
          <li
            className={`sch-week__day${working ? ' is-working' : ''}${originated ? ' is-unresolved' : ''}`}
            key={day.dayOfWeek}
            title={title}
          >
            <span className="sch-week__name">{day.short}</span>
            <span className="sch-week__shift">{text}</span>
          </li>
        )
      })}
    </ul>
  )
}

export default WeekGrid
