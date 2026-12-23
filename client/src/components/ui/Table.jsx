import { ariaSortFor } from '../data/tableSort.js'
import { tableClassName } from './variants.js'
import Icon from './Icon.jsx'

/**
 * Table primitives.
 *
 * Contract
 * - `Table` owns the scroll container, the caption and the `aria-label` fallback; it renders a real
 *   `<table>` so row and column relationships survive a screen reader.
 * - the pieces below are deliberately thin: `TableHead`, `TableBody`, `TableRow`, `TableHeaderCell`
 *   and `TableCell` only add the semantics this product needs (`scope="col"`, `aria-sort`, alignment).
 * - a header cell that can sort renders a real `<button>` inside the `<th>` and carries `aria-sort`,
 *   which is how a screen reader announces the current order.
 * - an empty or failed table is not rendered here: the screen swaps the table's body for an
 *   `EmptyState` or `ErrorState`, so the table never shows a row of dashes to mean "nothing".
 */
export function Table({ caption = null, label = null, dense = false, stickyHeader = true, className = '', children, ...rest }) {
  return (
    <div className="table-scroll">
      <table
        className={tableClassName({ dense, stickyHeader, className })}
        aria-label={caption === null ? (label ?? undefined) : undefined}
        {...rest}
      >
        {caption !== null ? <caption className="table__caption">{caption}</caption> : null}
        {children}
      </table>
    </div>
  )
}

export function TableHead({ children, className = '' }) {
  return <thead className={`table__head ${className}`.trim()}>{children}</thead>
}

export function TableBody({ children, className = '' }) {
  return <tbody className={`table__body ${className}`.trim()}>{children}</tbody>
}

export function TableRow({ interactive = false, className = '', children, ...rest }) {
  return (
    <tr className={`table__row${interactive ? ' table__row--interactive' : ''} ${className}`.trim()} {...rest}>
      {children}
    </tr>
  )
}

export function TableHeaderCell({
  sortable = false,
  sortKey = null,
  sort = null,
  onSort = null,
  align = 'left',
  width = undefined,
  className = '',
  children,
}) {
  const activeSort = ariaSortFor(sort, sortKey)
  const classes = `table__th table__th--${align} ${className}`.trim()

  if (sortable !== true) {
    return (
      <th scope="col" className={classes} style={width === undefined ? undefined : { width }}>
        {children}
      </th>
    )
  }

  return (
    <th scope="col" className={classes} style={width === undefined ? undefined : { width }} aria-sort={activeSort}>
      <button
        type="button"
        className={activeSort === 'none' ? 'table__sort' : 'table__sort is-sorted'}
        onClick={() => onSort?.(sortKey)}
      >
        <span>{children}</span>
        <Icon
          name={activeSort === 'descending' ? 'arrowDown' : 'arrowUp'}
          size={13}
          className="table__sort-icon"
        />
      </button>
    </th>
  )
}

export function TableCell({ align = 'left', className = '', children, ...rest }) {
  return (
    <td className={`table__td table__td--${align} ${className}`.trim()} {...rest}>
      {children}
    </td>
  )
}

/** A full-width row used for a state panel, keeping the table's column geometry. */
export function TableStateRow({ colSpan, children }) {
  return (
    <TableRow>
      <td className="table__state-cell" colSpan={colSpan}>
        {children}
      </td>
    </TableRow>
  )
}

export default Table
