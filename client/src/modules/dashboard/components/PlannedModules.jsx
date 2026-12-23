import Badge from '../../../components/ui/Badge.jsx'

/**
 * What this product will contain, and does not yet.
 *
 * Contract
 * - props: `items` (`[{ id, label, description, permission }]`).
 * - nothing here is a link and nothing pretends to work: each row names the module, the permission
 *   it will need and the fact that the API does not exist yet. This is the honest version of the
 *   placeholder dashboards that used to promise sixteen modules and deliver none.
 */
function PlannedModules({ items = [] }) {
  if (items.length === 0) return null

  return (
    <ul className="planned">
      {items.map((item) => (
        <li className="planned__item" key={item.id}>
          <div className="planned__text">
            <p className="planned__label">{item.label}</p>
            {item.description !== null ? <p className="planned__description">{item.description}</p> : null}
          </div>
          <div className="planned__meta">
            {item.permission !== null ? (
              <code className="planned__permission">{item.permission}</code>
            ) : null}
            <Badge tone="neutral" size="sm">
              Awaiting API
            </Badge>
          </div>
        </li>
      ))}
    </ul>
  )
}

export default PlannedModules
