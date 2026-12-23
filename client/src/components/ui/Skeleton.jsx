import { skeletonClassName } from './variants.js'

/**
 * Placeholder blocks shaped like the content that is loading.
 *
 * Contract
 * - props: `variant` (text | title | circle | block), `width`, `height`, `radius`, `className`.
 * - every skeleton sits inside a container that owns `aria-busy="true"` and a visually hidden
 *   loading sentence; the blocks themselves are `aria-hidden`, because announcing six grey
 *   rectangles helps nobody.
 * - the shapes are approximate on purpose. A skeleton that guesses the exact height of future
 *   content is a maintenance cost for a brief flash.
 */
function Skeleton({ variant = 'text', width = undefined, height = undefined, radius = undefined, className = '' }) {
  return (
    <span
      className={skeletonClassName({ variant, className })}
      style={{ width, height, borderRadius: radius }}
      aria-hidden="true"
    />
  )
}

/** A paragraph of skeleton lines, with a short last line so it reads as text. */
export function SkeletonText({ lines = 3, className = '' }) {
  return (
    <span className={`skeleton-text ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        <Skeleton key={index} variant="text" width={index === lines - 1 ? '62%' : '100%'} />
      ))}
    </span>
  )
}

/** Skeleton rows for a table that is loading, shaped like the columns it will hold. */
export function SkeletonTable({ rows = 5, columns = 4 }) {
  return (
    <div className="skeleton-table" aria-hidden="true">
      {Array.from({ length: rows }, (_, rowIndex) => (
        <div className="skeleton-table__row" key={rowIndex}>
          {Array.from({ length: columns }, (_, columnIndex) => (
            <Skeleton key={columnIndex} variant="text" width={columnIndex === 0 ? '34%' : '18%'} />
          ))}
        </div>
      ))}
    </div>
  )
}

export default Skeleton
