import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, TableStateRow } from '../ui/Table.jsx'

/**
 * A table driven by a column definition.
 *
 * Contract
 * - props: `columns` (`[{ key, header, render?, sortable?, align?, width? }]`), `rows`, `rowKey`
 *   (a string field name or a function), `sort` + `onSortChange`, `caption` or `label`,
 *   `dense`, `emptyState` (a node rendered when there are no rows).
 * - the columns decide what is shown; `render` receives `(row, index)` and must return a node.
 * - the table renders exactly the rows it is given. Paging, filtering and fetching belong to the
 *   screen: a table that fetches is a table you cannot reuse.
 * - if `rows` is empty and `emptyState` is supplied, the state is rendered inside the table's
 *   geometry, so the header stays put and the page does not jump when a filter returns nothing.
 */
function DataTable({
  columns = [],
  rows = [],
  rowKey = 'id',
  sort = null,
  onSortChange = null,
  caption = null,
  label = null,
  dense = false,
  emptyState = null,
  interactiveRows = false,
  onRowClick = null,
  className = '',
}) {
  const keyFor = (row, index) => {
    if (typeof rowKey === 'function') return rowKey(row, index)
    return row?.[rowKey] ?? index
  }

  return (
    <Table caption={caption} label={label} dense={dense} className={className}>
      <TableHead>
        <TableRow>
          {columns.map((column) => (
            <TableHeaderCell
              key={column.key}
              sortable={column.sortable === true && onSortChange !== null}
              sortKey={column.key}
              sort={sort}
              onSort={onSortChange ?? undefined}
              align={column.align ?? 'left'}
              width={column.width}
            >
              {column.header}
            </TableHeaderCell>
          ))}
        </TableRow>
      </TableHead>

      <TableBody>
        {rows.length === 0 && emptyState !== null ? (
          <TableStateRow colSpan={columns.length}>{emptyState}</TableStateRow>
        ) : (
          rows.map((row, index) => (
            <TableRow
              key={keyFor(row, index)}
              interactive={interactiveRows === true}
              onClick={onRowClick === null ? undefined : () => onRowClick(row, index)}
            >
              {columns.map((column) => (
                <TableCell key={column.key} align={column.align ?? 'left'} data-label={column.header}>
                  {column.render ? column.render(row, index) : (row?.[column.key] ?? '—')}
                </TableCell>
              ))}
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  )
}

export default DataTable
