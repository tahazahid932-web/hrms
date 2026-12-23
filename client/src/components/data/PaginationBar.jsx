import Button from '../ui/Button.jsx'
import Select from '../ui/Select.jsx'
import { paginationRange, paginationView, MAX_PAGE_SIZE } from '../../lib/query.js'

const DEFAULT_SIZES = Object.freeze([20, 50, 100])

/**
 * The pager under a list.
 *
 * Contract
 * - props: `pagination` (the server's `{ page, pageSize, total, totalPages }`), `onPageChange`,
 *   `onPageSizeChange`, `pageSizes`, `disabled`.
 * - the range is read from the page the server answered, never recomputed from a row count the
 *   client guessed. `paginationRange` owns that arithmetic and is tested without a DOM.
 * - the count is in a polite live region: a filter that changes the result arrives as an announcement
 *   for a screen reader, in the same way the table visibly changes for everybody else.
 * - the two buttons are disabled at the ends rather than hidden, so the control does not move under
 *   the pointer, and each carries its own accessible name ("Previous page", "Next page").
 * - page sizes are the server's own limit: 1 to `MAX_PAGE_SIZE`. The list offered is a short one, but
 *   a size the server would reject is never in it.
 */
function PaginationBar({
  pagination,
  onPageChange,
  onPageSizeChange = null,
  pageSizes = DEFAULT_SIZES,
  disabled = false,
  className = '',
}) {
  const view = paginationView(pagination)
  const range = paginationRange(pagination)
  const sizes = pageSizes.filter((size) => Number.isInteger(size) && size >= 1 && size <= MAX_PAGE_SIZE)

  return (
    <nav className={`pager ${className}`.trim()} aria-label="Pagination">
      <p className="pager__info" aria-live="polite">
        {range.text}
      </p>

      <div className="pager__controls">
        {onPageSizeChange !== null && sizes.length > 0 ? (
          <div className="pager__size">
            <Select
              label="Rows per page"
              labelHidden
              size="sm"
              value={String(view.pageSize)}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              options={sizes.map((size) => ({ value: String(size), label: `${size} per page` }))}
              disabled={disabled}
            />
          </div>
        ) : null}

        <p className="pager__page">
          Page {view.page} of {Math.max(view.totalPages, 1)}
        </p>

        <Button
          variant="secondary"
          size="sm"
          leadingIcon="chevronLeft"
          onClick={() => onPageChange(view.page - 1)}
          disabled={disabled || view.hasPrevious !== true}
          aria-label="Previous page"
        >
          Previous
        </Button>

        <Button
          variant="secondary"
          size="sm"
          trailingIcon="chevronRight"
          onClick={() => onPageChange(view.page + 1)}
          disabled={disabled || view.hasNext !== true}
          aria-label="Next page"
        >
          Next
        </Button>
      </div>
    </nav>
  )
}

export default PaginationBar
