import Button from '../ui/Button.jsx'

/**
 * The buttons at the end of a table row.
 *
 * Contract
 * - props: `actions`, a list of `{ key, label, onSelect, tone, disabled, hidden }`. `tone` is a
 *   `Button` variant (`secondary`, `quiet`, `danger`).
 * - one shape for every list: navigation and editing are quiet, a status change is secondary, and the
 *   consequential one is the only thing tinted. A row with four equally loud buttons is a row nobody
 *   reads.
 * - a hidden action is not rendered at all. Permissions are decided by the caller — the row does not
 *   know who is looking — so an account without `branch.update` simply passes fewer actions.
 * - the buttons sit inside a table cell, so each one is a real `<button type="button">` (never a
 *   submit) and keeps its label; the label is the accessible name, which is why it is never an icon
 *   alone.
 */
function RowActions({ actions = [], className = '' }) {
  const visible = actions.filter((action) => action.hidden !== true)
  if (visible.length === 0) return null

  return (
    <div className={`row-actions ${className}`.trim()}>
      {visible.map((action) => (
        <Button
          key={action.key}
          variant={action.tone ?? 'quiet'}
          size="sm"
          onClick={action.onSelect}
          disabled={action.disabled === true}
        >
          {action.label}
        </Button>
      ))}
    </div>
  )
}

export default RowActions
