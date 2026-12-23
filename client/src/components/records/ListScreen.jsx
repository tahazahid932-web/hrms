import Button from '../ui/Button.jsx'
import Card from '../ui/Card.jsx'
import EmptyState from '../ui/EmptyState.jsx'
import { SkeletonTable } from '../ui/Skeleton.jsx'
import Can from '../../access/Can.jsx'
import DataTable from '../data/DataTable.jsx'
import FilterBar from '../data/FilterBar.jsx'
import PaginationBar from '../data/PaginationBar.jsx'
import ResourceView from '../data/ResourceView.jsx'
import { countActiveFilters } from '../../lib/query.js'

/**
 * The frame every list screen in the HR modules shares.
 *
 * Lives here rather than in one module because employees and organisation are the same kind of
 * screen, and two copies of this frame would drift into two slightly different tables.
 *
 * Contract
 * - props: `resource` (a `useList` result), `filterDefinitions`, `values`, `onFilterChange`,
 *   `onClearFilters`, `description`, `area`, `permission`, `caption`, `columns`, `create`, `empty`,
 *   `notice`, `dense`, `sort`, `onSortChange`.
 * - the card has no title: the page heading above it already says "Branches", and a card that repeats
 *   the heading teaches nobody anything. The description stays because it says something the heading
 *   does not — what a row of this table means.
 * - it renders the card, the toolbar, the five states and the pager; a screen supplies the columns,
 *   the filters and its dialogs, and nothing else. Five screens written this way cannot drift into
 *   five slightly different tables, which is the failure mode a "make it consistent" brief invites.
 * - the empty state distinguishes the two empties. A filter that matched no row offers "Clear
 *   filters"; a list that is genuinely empty explains what would put something in it.
 * - `create` is `{ label, icon, permission, onClick, disabled, disabledReason }`. The button is drawn
 *   only when the account demonstrably holds `permission`; the reason a disabled one is disabled is a
 *   `title`, because a disabled control with no explanation is a puzzle.
 * - sorting is opt-in per screen, because it is opt-in per endpoint. Pass `sort` and `onSortChange`
 *   and mark the columns that are sortable; leave both out and no header is a button. A sortable
 *   header on an endpoint that ignores `sort` is a click that changes nothing, which reads as a
 *   broken table.
 * - a column's `key` is also its sort field, so a column sorted by a column it does not display is
 *   named after the field it sorts by.
 */
function ListScreen({
  resource,
  filterDefinitions,
  values,
  onFilterChange,
  onClearFilters,
  description,
  area,
  permission,
  caption,
  columns,
  create = null,
  empty,
  notice = null,
  dense = false,
  sort = null,
  onSortChange = null,
}) {
  const filtered = countActiveFilters(values) > 0
  const loading = resource.status === 'loading'

  return (
    <Card
      description={description}
      actions={
        create === null ? null : (
          <Can permission={create.permission}>
            <Button
              size="sm"
              leadingIcon={create.icon ?? undefined}
              onClick={create.onClick}
              disabled={create.disabled === true}
              title={create.disabled === true ? create.disabledReason : undefined}
            >
              {create.label}
            </Button>
          </Can>
        )
      }
    >
      {notice}

      <FilterBar
        filters={filterDefinitions}
        values={values}
        onChange={onFilterChange}
        onClear={onClearFilters}
        disabled={loading}
        actions={
          <Button size="sm" variant="quiet" leadingIcon="refresh" onClick={resource.reload} disabled={loading}>
            Refresh
          </Button>
        }
      />

      <ResourceView
        resource={resource}
        permission={permission}
        area={area}
        loading={<SkeletonTable rows={6} columns={columns.length} />}
        empty={
          <EmptyState
            icon={empty.icon ?? 'inbox'}
            variant={filtered ? 'filtered' : 'empty'}
            title={filtered ? (empty.filteredTitle ?? 'No record matches these filters') : empty.title}
            description={
              filtered
                ? (empty.filteredDescription ?? 'Widen the search or clear the filters to see the rest.')
                : empty.description
            }
            action={
              filtered ? (
                <Button variant="secondary" size="sm" onClick={onClearFilters}>
                  Clear filters
                </Button>
              ) : null
            }
          />
        }
      >
        {(data) => (
          <>
            <DataTable
              columns={columns}
              rows={data.data}
              caption={caption}
              dense={dense}
              sort={sort}
              onSortChange={onSortChange}
            />
            <PaginationBar
              pagination={data.pagination}
              onPageChange={resource.setPage}
              onPageSizeChange={resource.setPageSize}
              disabled={loading}
            />
          </>
        )}
      </ResourceView>
    </Card>
  )
}

export default ListScreen
