import { cardClassName } from './variants.js'

/**
 * A surface for one idea.
 *
 * Contract
 * - props: `title`, `description`, `actions`, `footer`, `padding` (none | sm | md | lg), `as`.
 * - it is a `<section>` by default so its heading joins the document outline; pass `as="article"`
 *   for a row in a list of independent things.
 * - a card never nests a card. Inner grouping is a `card__section` divider, because a card inside a
 *   card is the fastest way to make a dense screen look like a template.
 * - no shadow: a hairline border is the only separation, so four cards side by side stay calm.
 */
function Card({
  title = null,
  description = null,
  actions = null,
  footer = null,
  padding = 'md',
  as: Element = 'section',
  className = '',
  bodyClassName = '',
  children,
  ...rest
}) {
  return (
    <Element className={cardClassName({ padding, className })} {...rest}>
      {title !== null || actions !== null ? (
        <header className="card__header">
          <div className="card__heading">
            {title !== null ? <h2 className="card__title">{title}</h2> : null}
            {description !== null ? <p className="card__description">{description}</p> : null}
          </div>
          {actions !== null ? <div className="card__actions">{actions}</div> : null}
        </header>
      ) : null}

      {children !== undefined ? <div className={`card__body ${bodyClassName}`.trim()}>{children}</div> : null}

      {footer !== null ? <footer className="card__footer">{footer}</footer> : null}
    </Element>
  )
}

export default Card
