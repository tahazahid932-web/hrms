import Icon from './Icon.jsx'
import { statePanelClassName } from './variants.js'

/**
 * A deliberate empty state.
 *
 * Contract
 * - props: `title`, `description`, `icon`, `action`, `variant` ('empty' | 'filtered'), `tone`.
 * - the two variants say different things. `empty` means there is nothing yet ("No branches have been
 *   created"). `filtered` means there may be rows but these filters matched none, and it offers a
 *   reset — a screen that shows the same sentence for both teaches users to distrust the list.
 * - `description` states what would put something here. "No data" is not an explanation.
 */
function EmptyState({
  title,
  description = null,
  icon = 'inbox',
  action = null,
  variant = 'empty',
  tone = 'neutral',
  className = '',
}) {
  return (
    <div className={statePanelClassName({ tone, className })} data-variant={variant}>
      <span className="state-panel__icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <p className="state-panel__title">{title}</p>
      {description !== null ? <p className="state-panel__text">{description}</p> : null}
      {action !== null ? <div className="state-panel__action">{action}</div> : null}
    </div>
  )
}

export default EmptyState
