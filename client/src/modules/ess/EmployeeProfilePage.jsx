import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { fetchProfile } from '../../api/ess.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { ESS_STATUS, describeProfile } from '../../ess/viewModel.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { DetailList, EssFailure, EssLoading } from './EssStates.jsx'

function Section({ title, description, children }) {
  return (
    <section className="panel ess-section">
      <h2 className="panel__title">{title}</h2>
      {description ? <p className="panel__text">{description}</p> : null}
      {children}
    </section>
  )
}

function Record({ heading, lines, isPrimary, meta }) {
  return (
    <article className="ess-record">
      <header className="ess-record__header">
        <h3 className="ess-record__heading">{heading}</h3>
        {isPrimary ? <span className="badge">Primary</span> : null}
      </header>
      {meta ? <p className="ess-record__meta">{meta}</p> : null}
      {lines.length === 0 ? (
        <p className="ess-empty">No details recorded.</p>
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

/**
 * The employee's own profile.
 *
 * Read-only by design: ESS-02 has no write route, so the screen offers no edit control. Every
 * value comes from `GET /ess/profile` — the request carries no identifier, because the server
 * resolves the employee from the session.
 */
function EmployeeProfilePage() {
  const { status, data, failure, reload } = useEssResource(fetchProfile)
  const profile = useMemo(() => describeProfile(data), [data])

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.DASHBOARD}>Back to dashboard</Link>
      </p>

      {status === ESS_STATUS.LOADING ? <EssLoading label="Loading your profile" /> : null}

      {status === ESS_STATUS.ERROR && failure !== null ? (
        <EssFailure failure={failure} onRetry={reload} />
      ) : null}

      {status === ESS_STATUS.READY ? (
        <>
          <section className="panel ess-hero">
            <div>
              <p className="ess-hero__eyebrow">My record</p>
              <h2 className="ess-hero__name">{profile.displayName ?? 'Your employee record'}</h2>
              {profile.employeeNumber !== null ? (
                <p className="ess-hero__meta">{profile.employeeNumber}</p>
              ) : null}
            </div>
            <span className="badge">Read-only</span>
          </section>

          <Section title="Name">
            <DetailList rows={profile.name} emptyLabel="No name is recorded for this account." />
          </Section>

          <Section title="Personal details">
            <DetailList
              rows={profile.identity}
              emptyLabel="No personal details are recorded."
            />
          </Section>

          <Section title="Contact">
            <DetailList
              rows={profile.contact}
              emptyLabel="No contact details are recorded. Ask an administrator to add them."
            />
          </Section>

          <Section
            title="Employment"
            description="Employment details are maintained by HR and cannot be changed here."
          >
            <DetailList
              rows={profile.employment}
              emptyLabel="No employment details are recorded."
            />
          </Section>

          <Section title="Addresses">
            {profile.addresses.length === 0 ? (
              <p className="ess-empty">No addresses are recorded.</p>
            ) : (
              <div className="ess-records">
                {profile.addresses.map((address) => (
                  <Record
                    key={`${address.heading}-${address.lines.join('|')}`}
                    heading={address.heading}
                    isPrimary={address.isPrimary}
                    lines={address.lines}
                  />
                ))}
              </div>
            )}
          </Section>

          <Section title="Emergency contacts">
            {profile.emergencyContacts.length === 0 ? (
              <p className="ess-empty">No emergency contacts are recorded.</p>
            ) : (
              <div className="ess-records">
                {profile.emergencyContacts.map((contact) => (
                  <Record
                    key={`${contact.heading}-${contact.lines.join('|')}`}
                    heading={contact.heading}
                    meta={contact.relationship}
                    isPrimary={contact.isPrimary}
                    lines={contact.lines}
                  />
                ))}
              </div>
            )}
          </Section>
        </>
      ) : null}
    </div>
  )
}

export default EmployeeProfilePage
