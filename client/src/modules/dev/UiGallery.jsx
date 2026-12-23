import { useState } from 'react'
import FactList from '../dashboard/components/FactList.jsx'
import PlannedModules from '../dashboard/components/PlannedModules.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Breadcrumbs from '../../components/ui/Breadcrumbs.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import DataTable from '../../components/data/DataTable.jsx'
import Dropdown, { MenuItem } from '../../components/ui/Dropdown.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import ErrorState from '../../components/ui/ErrorState.jsx'
import Icon from '../../components/ui/Icon.jsx'
import IconButton from '../../components/ui/IconButton.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import Modal from '../../components/ui/Modal.jsx'
import PageHeader from '../../components/ui/PageHeader.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton, { SkeletonTable, SkeletonText } from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import TextField from '../../components/ui/TextField.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import Tooltip from '../../components/ui/Tooltip.jsx'
import Sidebar from '../../components/layout/Sidebar.jsx'
import Topbar from '../../components/layout/Topbar.jsx'
import { initialShellState, VIEWPORT } from '../../components/layout/shellState.js'
import { resolveNavigation } from '../../access/navigation.js'
import { IMPLEMENTED_PERMISSIONS } from '../../auth/permissions.js'
import { useToast } from '../../hooks/useToast.js'
import { nextSort } from '../../components/data/tableSort.js'
import { describeFailure } from '../../lib/errors.js'

/**
 * The design system, on one page.
 *
 * Development only. It exists so the primitives can be reviewed in every state at once — including
 * the ones a normal screen rarely reaches (an error with a retry, an empty filtered list, a disabled
 * button, a focused tab) — and so the shell can be looked at without a session. It is not part of
 * the product, it is not linked from anywhere, and it is excluded from a production build.
 */

const SWATCHES = [
  ['--sw-accent', 'Brand'],
  ['--sw-success', 'Success'],
  ['--sw-warning', 'Warning'],
  ['--sw-danger', 'Danger'],
  ['--sw-info', 'Information'],
  ['--sw-neutral', 'Neutral'],
  ['--sw-text', 'Text'],
  ['--sw-text-muted', 'Muted text'],
  ['--sw-border', 'Border'],
  ['--sw-surface-muted', 'Surface muted'],
]

const ROWS = [
  { id: '1', name: 'Amara Okafor', department: 'Finance', status: 'Active', joined: '2021-03-01' },
  { id: '2', name: 'Daniel Mensah', department: 'Operations', status: 'Probation', joined: '2024-11-12' },
  { id: '3', name: 'Priya Raman', department: 'Engineering', status: 'Active', joined: '2019-07-22' },
]

const COLUMNS = [
  { key: 'name', header: 'Employee', sortable: true, render: (row) => row.name },
  { key: 'department', header: 'Department', sortable: true },
  {
    key: 'status',
    header: 'Status',
    render: (row) => (
      <Badge tone={row.status === 'Active' ? 'success' : 'warning'} size="sm">
        {row.status}
      </Badge>
    ),
  },
  { key: 'joined', header: 'Joined', align: 'right' },
]

function Section({ title, description, children }) {
  return (
    <section className="gallery__section">
      <header className="gallery__section-header">
        <h2 className="gallery__section-title">{title}</h2>
        {description ? <p className="gallery__section-description">{description}</p> : null}
      </header>
      <div className="gallery__section-body">{children}</div>
    </section>
  )
}

function UiGallery() {
  const { toast } = useToast()
  const [modalOpen, setModalOpen] = useState(false)
  const [sort, setSort] = useState({ key: null, direction: null })
  const [textarea, setTextarea] = useState('')

  // A preview of the whole registry: every implemented permission, so the rail shows every entry.
  const groups = resolveNavigation({
    capabilities: { status: 'known', permissions: [...IMPLEMENTED_PERMISSIONS] },
    hasEmployeeRecord: true,
    includePlanned: true,
  })
  const shell = initialShellState({ viewport: VIEWPORT.DESKTOP })

  return (
    <div className="gallery">
      <header className="gallery__header">
        <div>
          <p className="gallery__eyebrow">Development only</p>
          <h1 className="gallery__title">Design system</h1>
          <p className="gallery__lead">
            Every primitive in every state. Not linked from the product and not part of a production
            build.
          </p>
        </div>
        <Badge tone="warning">/__ui</Badge>
      </header>

      <Section
        title="Colour tokens"
        description="One palette, semantic names. A status colour always comes as a text, soft background and border triple."
      >
        <div className="gallery__swatches">
          {SWATCHES.map(([token, label]) => (
            <div className="gallery__swatch" key={token}>
              <span
                className="gallery__swatch-chip"
                style={{ background: `var(${token})` }}
                aria-hidden="true"
              />
              <span className="gallery__swatch-label">{label}</span>
              <code className="gallery__swatch-token">{token}</code>
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="Type and spacing"
        description="14 px body, 13 px secondary, weights 400/500/600. Spacing on a 4 px grid."
      >
        <div className="gallery__type">
          <p className="gallery__type-2xl">Page title — 24 px semibold</p>
          <p className="gallery__type-xl">Section title — 20 px semibold</p>
          <p className="gallery__type-lg">Card title — 16 px semibold</p>
          <p>Body — 14 px regular, the default for everything a user reads.</p>
          <p className="u-muted">Secondary — 13 px, for metadata and hints.</p>
          <p className="gallery__type-overline">Overline — 11 px, tracked, upper case</p>
        </div>
        <div className="gallery__spacing">
          {[1, 2, 3, 4, 6, 8, 10].map((step) => (
            <span key={step} className="gallery__spacing-item">
              <span
                className="gallery__spacing-bar"
                style={{ width: `var(--sw-space-${step})` }}
                aria-hidden="true"
              />
              <code>space-{step}</code>
            </span>
          ))}
        </div>
      </Section>

      <Section
        title="Buttons"
        description="Five variants, three sizes, a loading state that keeps its width and a disabled state that looks disabled."
      >
        <div className="gallery__row">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Delete</Button>
          <Button variant="quiet">Quiet</Button>
        </div>
        <div className="gallery__row">
          <Button size="sm">Small</Button>
          <Button size="md">Medium</Button>
          <Button size="lg">Large</Button>
          <Button loading>Saving</Button>
          <Button disabled>Disabled</Button>
          <Button leadingIcon="check" variant="secondary">
            With icon
          </Button>
        </div>
        <div className="gallery__row">
          <IconButton label="Notifications" icon="bell" />
          <IconButton label="More actions" icon="moreHorizontal" variant="secondary" />
          <IconButton label="Remove" icon="close" variant="danger" size="sm" />
        </div>
      </Section>

      <Section
        title="Form controls"
        description="Labels, hints and errors are bound with aria-describedby; an invalid field is announced with its message."
      >
        <div className="gallery__grid gallery__grid--2">
          <TextField
            label="Work email"
            hint="Your organisation address."
            defaultValue="amara.okafor@systems.example"
          />
          <TextField
            label="Employee number"
            error="An employee with this number already exists."
            defaultValue="SW-1042"
          />
          <Select
            label="Department"
            placeholder="Choose a department"
            options={[
              { value: 'fin', label: 'Finance' },
              { value: 'ops', label: 'Operations' },
              { value: 'eng', label: 'Engineering' },
            ]}
          />
          <TextField label="Search" labelHidden placeholder="Search employees" leadingIcon="search" />
          <Textarea
            label="Reason for the correction"
            hint="Maximum 250 characters."
            maxLength={250}
            value={textarea}
            onChange={(event) => setTextarea(event.target.value)}
          />
          <div className="gallery__stack">
            <Checkbox label="Notify the employee" defaultChecked />
            <Checkbox label="Also email the manager" hint="Uses the address on the employee record." />
            <Checkbox label="Include a copy of the document" error="Choose the document to attach." />
          </div>
        </div>
      </Section>

      <Section
        title="Badges and avatars"
        description="Status is never carried by colour alone: every tone has a label."
      >
        <div className="gallery__row">
          <Badge tone="neutral">Closed</Badge>
          <Badge tone="accent">In review</Badge>
          <Badge tone="success" dot>
            Approved
          </Badge>
          <Badge tone="warning">Pending</Badge>
          <Badge tone="danger">Rejected</Badge>
          <Badge tone="info">Scheduled</Badge>
        </div>
        <div className="gallery__row">
          <Avatar name="Amara Okafor" />
          <Avatar name="Daniel Mensah" size="lg" />
          <Avatar name="Priya Raman" size="sm" />
          <Avatar name="Service account" tone="neutral" />
        </div>
      </Section>

      <Section title="Cards" description="A hairline border, no shadow, one title, one action area.">
        <div className="gallery__grid gallery__grid--3">
          <Card title="Card title" description="One idea per card.">
            <p className="u-muted">Body content sits under the title and above the footer.</p>
          </Card>
          <Card
            title="With an action"
            actions={
              <Button size="sm" variant="secondary">
                Edit
              </Button>
            }
            footer={<span className="u-muted">Updated 2 hours ago</span>}
          >
            <p className="u-muted">
              Actions live in the header, facts in the body, quiet context in the footer.
            </p>
          </Card>
          <Card title="Compact" padding="sm">
            <p className="u-muted">Small padding for dense dashboards.</p>
          </Card>
        </div>
      </Section>

      <Section
        title="Tables"
        description="Sortable headers are real buttons carrying aria-sort; an empty state keeps the table's geometry."
      >
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          caption="Employees (example rows)"
          sort={sort}
          onSortChange={(key) => setSort((current) => nextSort(current, key))}
        />
        <DataTable
          columns={COLUMNS}
          rows={[]}
          label="Empty table example"
          emptyState={
            <EmptyState
              variant="filtered"
              icon="search"
              title="No employees match these filters"
              description="Clear the department filter to see the full directory."
              action={
                <Button size="sm" variant="secondary">
                  Reset filters
                </Button>
              }
            />
          }
        />
      </Section>

      <Section
        title="Feedback states"
        description="Loading, skeleton, empty, error and a notice. Each one says what is happening and what can be done."
      >
        <div className="gallery__grid gallery__grid--2">
          <Card title="Loading">
            <LoadingState label="Loading attendance records" />
          </Card>
          <Card title="Skeleton">
            <SkeletonText lines={3} />
            <div className="gallery__skeletons">
              <Skeleton variant="circle" width={36} height={36} />
              <Skeleton variant="title" width="40%" />
            </div>
            <SkeletonTable rows={3} columns={3} />
          </Card>
          <Card title="Empty">
            <EmptyState
              title="No documents on file"
              description="Documents appear here once Human Resources uploads them."
            />
          </Card>
          <Card title="Error">
            <ErrorState
              failure={describeFailure({ status: 503 })}
              onRetry={() => toast({ tone: 'info', message: 'Retry pressed (gallery only).' })}
            />
          </Card>
          <Card title="Not permitted">
            <ErrorState failure={describeFailure({ status: 403 })} />
          </Card>
          <Card title="Notice">
            <InlineNotice tone="warning" title="Scope limit">
              This list shows only your department. Ask an administrator for a wider scope.
            </InlineNotice>
          </Card>
        </div>
      </Section>

      <Section
        title="Overlays"
        description="A dialog traps focus and closes on Escape; a menu is arrow-key navigable; a tooltip opens on hover and focus; tabs activate on arrow keys."
      >
        <div className="gallery__row">
          <Button onClick={() => setModalOpen(true)}>Open dialog</Button>
          <Dropdown
            label="Example menu"
            renderTrigger={(props) => (
              <Button variant="secondary" {...props}>
                Menu
              </Button>
            )}
          >
            <MenuItem
              onSelect={() => toast({ tone: 'success', message: 'Record opened (gallery only).' })}
            >
              Open record
            </MenuItem>
            <MenuItem onSelect={() => toast({ tone: 'info', message: 'Export queued (gallery only).' })}>
              Export
            </MenuItem>
            <MenuItem disabled>Delete (not permitted)</MenuItem>
          </Dropdown>
          <Tooltip label="Rows are limited to your scope.">
            <Button variant="quiet" leadingIcon="infoCircle">
              Hover or focus me
            </Button>
          </Tooltip>
          <Button
            variant="secondary"
            onClick={() =>
              toast({ tone: 'success', title: 'Saved', message: 'The change was recorded by the server.' })
            }
          >
            Raise a toast
          </Button>
        </div>

        <Tabs
          label="Example tabs"
          tabs={[
            {
              id: 'summary',
              label: 'Summary',
              content: <p className="u-muted">The default panel. Arrow keys move between tabs.</p>,
            },
            {
              id: 'attendance',
              label: 'Attendance',
              content: <p className="u-muted">A second panel, same page.</p>,
            },
            { id: 'documents', label: 'Documents', content: <p className="u-muted">A third panel.</p> },
          ]}
        />
      </Section>

      <Section
        title="Navigation pieces"
        description="Breadcrumbs and a page header, exactly as a screen renders them inside the shell."
      >
        <Breadcrumbs items={[{ label: 'Organisation' }, { label: 'Branches' }]} />
        <PageHeader
          title="Branches"
          badge="Organisation"
          description="The branches the organisation runs from, and the timezone their attendance is judged in."
          meta={<span>5 branches · 2 with attendance configured</span>}
          actions={<Button leadingIcon="check">New branch</Button>}
        />
      </Section>

      <Section
        title="Shell preview"
        description="The real sidebar and header components, rendered with a preview session. The full navigation registry is shown here, including the modules that are not reachable yet."
      >
        <div className="gallery__shell">
          <div className="gallery__shell-sidebar">
            <Sidebar
              groups={groups}
              pathname="/admin/dashboard"
              note="Preview only: the real shell lists just the destinations this session can reach."
            />
          </div>
          <div className="gallery__shell-main">
            <Topbar
              shell={shell}
              onToggleNav={() => {}}
              user={{ email: 'preview@systems.example', accountType: 'SYSTEM_ADMIN' }}
              hasEmployeeRecord
              onSignOut={() => {}}
              onSignOutEverywhere={() => {}}
            />
            <div className="app-content">
              <Breadcrumbs items={[{ label: 'Workspace' }, { label: 'Dashboard' }]} />
              <PageHeader
                title="Dashboard"
                badge="Administrator"
                description="What this session can reach, what the server has told us about it, and which modules are still waiting on an API."
              />
              <div className="gallery__grid gallery__grid--2">
                <Card title="Your session" description="What the server told us about this sign-in.">
                  <FactList
                    rows={[
                      { label: 'Account type', value: 'Administrator' },
                      { label: 'Permission data', value: 'Not provided by the session endpoint' },
                    ]}
                  />
                </Card>
                <Card
                  title="Waiting on the backend"
                  description="Modules with a designed interface and no API behind them yet."
                >
                  <PlannedModules
                    items={[
                      {
                        id: 'employees',
                        label: 'Employees',
                        description: 'The employee directory and every employee record.',
                        permission: 'employee.read',
                      },
                      {
                        id: 'payroll',
                        label: 'Payroll',
                        description: 'Pay runs, payslips and statutory deductions.',
                        permission: 'payroll.read',
                      },
                    ]}
                  />
                </Card>
              </div>
            </div>
          </div>
        </div>
      </Section>

      <Section
        title="Icons"
        description="Inline SVG on a 24 px grid. Decorative only: every control around an icon carries its own label."
      >
        <div className="gallery__icons">
          {[
            'dashboard',
            'employees',
            'attendance',
            'leave',
            'payroll',
            'recruitment',
            'performance',
            'training',
            'workforce',
            'office',
            'cafeteria',
            'helpdesk',
            'assets',
            'facilities',
            'meetings',
            'visitors',
            'parking',
            'grievances',
            'announcements',
            'reports',
            'ai',
            'search',
            'bell',
            'chevronDown',
            'chevronRight',
            'chevronLeft',
            'close',
            'check',
            'alertCircle',
            'infoCircle',
            'inbox',
            'moreHorizontal',
            'logout',
            'user',
            'key',
            'arrowUp',
            'arrowDown',
            'shield',
            'refresh',
            'grid',
          ].map((name) => (
            <span className="gallery__icon" key={name}>
              <Icon name={name} size={20} />
              <code>{name}</code>
            </span>
          ))}
        </div>
      </Section>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Confirm the change"
        description="A dialog states the consequence in the body and puts the verb on the button."
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => setModalOpen(false)}>Approve request</Button>
          </>
        }
      >
        <p className="u-muted">
          Approving this request cancels the employee&rsquo;s remaining leave for these days. Focus is
          trapped inside this dialog and returns to the button that opened it.
        </p>
      </Modal>
    </div>
  )
}

export default UiGallery
