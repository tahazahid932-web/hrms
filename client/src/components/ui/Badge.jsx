import { badgeClassName } from './variants.js'

/**
 * A short status label.
 *
 * Contract
 * - `tone` is one of neutral | accent | success | warning | danger | info. The tone is semantic, not
 *   decorative: success means approved or completed, warning means pending or attention, danger
 *   means rejected or failed, neutral means closed. A module maps its own statuses onto these tones
 *   and never invents a colour.
 * - the text always carries the meaning, so the colour is a reinforcement and never the only signal.
 */
function Badge({ tone = 'neutral', size = 'md', dot = false, className = '', children, ...rest }) {
  return (
    <span className={badgeClassName({ tone, size, className })} {...rest}>
      {dot === true ? <span className="badge__dot" aria-hidden="true" /> : null}
      {children}
    </span>
  )
}

export default Badge
