import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { fetchProfile } from '../../api/ess.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS, describeProfile } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import { DetailList, EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

/** One address or emergency contact: a heading, its lines, and whether it is the primary one. */
function Record({ heading, lines, isPrimary, meta }) {
  return (
    <article className="ess-record">
      <header className="ess-record__header">
        <h3 className="ess-record__heading">{heading}</h3>
        {isPrimary ? <Badge tone="accent">Primary</Badge> : null}
      </header>
      {meta ? <p className="ess-record__meta">{meta}</p> : null}
      {lines.length === 0 ? (
        <p className="org-page__hint">No details recorded.</p>
      ) : (
        <ul className="ess-record__lines">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </article>
  )
}

function Records({ records, emptyTitle }) {
  if (records.length === 0) return <EssEmpty title={emptyTitle} />

  return (
    <div className="ess-records">
      {records.map((record) => (
        <Record
          key={`${record.heading}-${record.lines.join('|')}`}
          heading={record.heading}
          meta={record.relationship ?? null}
          isPrimary={record.isPrimary}
          lines={record.lines}
        />
      ))}
    </div>
  )
}

/**
 * The employee's own profile.
 *
 * Read-only by design: ESS-02 has no write route, so the screen offers no edit control — the one
 * action it carries is a link to the change-request screen, which is where an allowlisted detail is
 * asked for. Every value comes from `GET /ess/profile`; the request carries no identifier, because
 * the server resolves the employee from the session.
 */
function EmployeeProfilePage() {
  const { status, data, failure, reload } = useEssResource(fetchProfile)
  const profile = useMemo(() => describeProfile(data), [data])

  return (
    <div className="org-page">
      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading your profile" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY ? (
        <>
          <Card
            title={profile.displayName ?? 'Your employee record'}
            description={profile.employeeNumber}
            actions={
              <>
                <Badge>Read-only</Badge>
                <Link className="button button--secondary button--sm" to={ESS_ROUTES.PROFILE_CHANGES}>
                  Request a change
                </Link>
              </>
            }
          />

          <Card title="Name">
            <DetailList rows={profile.name} emptyLabel="No name is recorded for this account." />
          </Card>

          <Card title="Personal details">
            <DetailList rows={profile.identity} emptyLabel="No personal details are recorded." />
          </Card>

          <Card title="Contact">
            <DetailList
              rows={profile.contact}
              emptyLabel="No contact details are recorded. Ask an administrator to add them."
            />
          </Card>

          <Card
            title="Employment"
            description="Employment details are maintained by HR and cannot be changed here."
          >
            <DetailList rows={profile.employment} emptyLabel="No employment details are recorded." />
          </Card>

          <Card title="Addresses">
            <Records records={profile.addresses} emptyTitle="No addresses are recorded." />
          </Card>

          <Card title="Emergency contacts">
            <Records
              records={profile.emergencyContacts}
              emptyTitle="No emergency contacts are recorded."
            />
          </Card>
        </>
      ) : null}
    </div>
  )
}

export default EmployeeProfilePage
