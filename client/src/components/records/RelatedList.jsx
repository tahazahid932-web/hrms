import { Link } from 'react-router-dom'
import Card from '../ui/Card.jsx'
import DataTable from '../data/DataTable.jsx'
import EmptyState from '../ui/EmptyState.jsx'
import ResourceView from '../data/ResourceView.jsx'
import Skeleton from '../ui/Skeleton.jsx'

/**
 * A short list of records that belong to the one above it: the children of a department, the
 * positions of a designation, the locations inside a branch.
 *
 * Contract
 * - props: `title`, `description`, `resource` (a `useResource` result whose data is one page of
 *   rows), `columns`, `empty` (the sentence for "nothing here yet"), `permission`, `area`,
 *   `moreTo`/`moreLabel` (a link to the full list with the filter already applied), `caption`.
 * - it loads through `useResource` by its invalidation key, so a write that changes one of these rows
 *   refreshes this card without the parent screen doing anything.
 * - the boundary is one level: the API has `children` and `parent` endpoints and no whole-tree call,
 *   so a hierarchy is walked by opening a record, never by fetching a tree that could be huge.
 * - a failure inside this card does not take the page down: the page is about the record, and a card
 *   that cannot load says so in place.
 */
function RelatedList({
  title,
  description = null,
  resource,
  columns,
  empty,
  permission = null,
  area = 'this list',
  moreTo = null,
  moreLabel = 'See the full list',
  caption = null,
}) {
  return (
    <Card
      title={title}
      description={description}
      actions={
        moreTo === null ? null : (
          <Link className="u-link" to={moreTo}>
            {moreLabel}
          </Link>
        )
      }
    >
      <ResourceView
        resource={resource}
        permission={permission}
        area={area}
        loading={<Skeleton variant="block" height={120} />}
        empty={<EmptyState title={empty.title} description={empty.description} icon={empty.icon ?? 'inbox'} />}
      >
        {(data) => <DataTable rows={data.data} columns={columns} caption={caption ?? title} dense />}
      </ResourceView>
    </Card>
  )
}

export default RelatedList
