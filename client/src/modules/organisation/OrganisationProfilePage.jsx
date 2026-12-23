import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PERMISSIONS } from '../../auth/permissions.js'
import Can from '../../access/Can.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import ResourceView from '../../components/data/ResourceView.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import FactGrid from '../../components/records/FactGrid.jsx'
import OrganisationForm from './components/OrganisationForm.jsx'
import { ORGANISATION_ROUTES, branchesOfOrganisationPath } from './paths.js'
import { useOrganisation } from './useOrganisation.js'
import { describeOrganisation, statusBadge } from './viewModel.js'

const AREAS = [
  {
    to: ORGANISATION_ROUTES.BRANCHES,
    label: 'Branches',
    description: 'The offices, plants and warehouses the organisation runs from.',
  },
  {
    to: ORGANISATION_ROUTES.DEPARTMENTS,
    label: 'Departments',
    description: 'The department tree inside each branch, with cost centres.',
  },
  {
    to: ORGANISATION_ROUTES.LOCATIONS,
    label: 'Locations',
    description: 'Sites, buildings, floors, rooms and desks.',
  },
  {
    to: ORGANISATION_ROUTES.DESIGNATIONS,
    label: 'Designations',
    description: 'Job titles with a grade and a job family.',
  },
  {
    to: ORGANISATION_ROUTES.POSITIONS,
    label: 'Positions',
    description: 'Approved headcount slots and their reporting lines.',
  },
]

/**
 * The organisation record: the root every branch, department and position belongs to.
 *
 * Contract
 * - one row, so there is no list, no filter and nothing to page. `GET /organisation` answers with the
 *   active organisation or a `404` when none is configured. Everywhere else a `404` is "not found, or
 *   not yours" and is reported as such; here it is the first-run state of a deployment, so it is
 *   translated into the empty state that names the next step. A fresh install is not broken, and an
 *   error panel with a retry button that cannot help would say it was.
 * - no screen in this module can *create* the organisation: setup happens once, out of band, and
 *   `organisation.create` is not offered here. Editing is the only write, and it is gated on
 *   `organisation.update`.
 * - the tax identifier is not shown and not editable — the server keeps it as ciphertext and rejects
 *   a plaintext write. Saying so is better than an empty field with a familiar label.
 * - the five areas below are the real screens, not a summary of counts: the API has no aggregate for
 *   "how many branches", and inventing one here would be a number nobody can check.
 */
function OrganisationProfilePage() {
  const organisation = useOrganisation()
  const firstRun = organisation.status === 'error' && organisation.failure?.status === 404
  const view = firstRun ? { ...organisation, status: 'empty', data: null, failure: null } : organisation
  const [editing, setEditing] = useState(null)

  return (
    <div className="org-page">
      <ResourceView
        resource={view}
        permission={PERMISSIONS.ORGANISATION.READ}
        area="the organisation record"
        loading={<Skeleton variant="block" height={240} />}
        empty={
          <EmptyState
            icon="office"
            title="No organisation is configured"
            description="Nothing is set up yet, or the record is outside the part of the organisation your account can reach. An administrator with global scope has to create it before branches can be added."
          />
        }
      >
        {(record) => {
          const status = statusBadge(record.isActive)

          return (
            <>
              <Card
                title={record.displayName ?? record.legalName}
                description="One row per deployment, edited in place. Nothing in this build creates or removes it."
                actions={
                  <>
                    <Badge tone={status.tone} dot>
                      {status.label}
                    </Badge>
                    <Can permission={PERMISSIONS.ORGANISATION.UPDATE}>
                      <Button size="sm" variant="secondary" leadingIcon="grid" onClick={() => setEditing(record)}>
                        Edit
                      </Button>
                    </Can>
                  </>
                }
              >
                <FactGrid rows={describeOrganisation(record)} />

                <InlineNotice tone="info" title="Tax identifier" className="org-page__note">
                  <p>
                    The tax identifier is stored encrypted and cannot be written through this API until the
                    application-layer encryption service exists. It is deliberately absent from this screen
                    rather than shown as an empty field.
                  </p>
                </InlineNotice>
              </Card>

              <Card
                title="Structure"
                description="Each area is its own screen, with its own filters, and the same data the API serves."
                actions={
                  <Link className="u-link" to={branchesOfOrganisationPath(record.id)}>
                    Branches of this organisation
                  </Link>
                }
              >
                <ul className="org-areas">
                  {AREAS.map((area) => (
                    <li className="org-areas__item" key={area.to}>
                      <Link className="org-areas__link" to={area.to}>
                        {area.label}
                      </Link>
                      <p className="org-areas__text">{area.description}</p>
                    </li>
                  ))}
                </ul>
              </Card>

              {editing !== null ? (
                <OrganisationForm record={editing} onClose={() => setEditing(null)} />
              ) : null}
            </>
          )
        }}
      </ResourceView>
    </div>
  )
}

export default OrganisationProfilePage
