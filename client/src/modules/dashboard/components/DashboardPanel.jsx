import Card from '../../../components/ui/Card.jsx'
import Badge from '../../../components/ui/Badge.jsx'

/**
 * A dashboard panel with a provenance line.
 *
 * Contract
 * - props: `title`, `description`, `badge`, `source`, `footer`, `children`.
 * - `source` names the endpoint the panel's contents came from and is rendered under the title. It
 *   exists so a reader can tell a real number from a static explanation without asking anyone.
 */
function DashboardPanel({ title, description = null, badge = null, source = null, footer = null, className = '', children }) {
  return (
    <Card
      className={className}
      title={title}
      description={description}
      actions={badge === null ? null : <Badge tone={badge.tone ?? 'neutral'}>{badge.label}</Badge>}
      footer={footer}
    >
      {children}
      {source !== null ? <p className="dashboard-panel__source">Source: {source}</p> : null}
    </Card>
  )
}

export default DashboardPanel
