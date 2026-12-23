import BranchDetailPage from '../../modules/organisation/BranchDetailPage.jsx'
import BranchesPage from '../../modules/organisation/BranchesPage.jsx'
import DepartmentDetailPage from '../../modules/organisation/DepartmentDetailPage.jsx'
import DepartmentsPage from '../../modules/organisation/DepartmentsPage.jsx'
import DesignationDetailPage from '../../modules/organisation/DesignationDetailPage.jsx'
import DesignationsPage from '../../modules/organisation/DesignationsPage.jsx'
import LocationDetailPage from '../../modules/organisation/LocationDetailPage.jsx'
import LocationsPage from '../../modules/organisation/LocationsPage.jsx'
import OrganisationProfilePage from '../../modules/organisation/OrganisationProfilePage.jsx'
import PositionDetailPage from '../../modules/organisation/PositionDetailPage.jsx'
import PositionsPage from '../../modules/organisation/PositionsPage.jsx'
import { ORGANISATION_ROUTES } from '../../modules/organisation/paths.js'

/**
 * Organisation structure.
 *
 * The paths come from `ORGANISATION_ROUTES`, so the router and the navigation registry cannot
 * disagree about where a screen lives. The handles carry the page title, the one-line description and
 * the breadcrumbs the shell renders; a detail route's title is static ("Branch") because the record's
 * own name arrives with the response, and the page states it in its card heading.
 *
 * Each screen asks the API for its data and renders the refusal it gets. Nothing here decides
 * authority: the route table is a list of destinations, not a permission list.
 */
export const organisationRoutes = [
  {
    path: ORGANISATION_ROUTES.PROFILE,
    element: <OrganisationProfilePage />,
    handle: {
      title: 'Organisation',
      badge: 'Administration',
      description: 'The legal record every branch, department and position belongs to.',
      breadcrumbs: [{ label: 'Organisation' }],
    },
  },
  {
    path: ORGANISATION_ROUTES.BRANCHES,
    element: <BranchesPage />,
    handle: {
      title: 'Branches',
      description: 'Where the organisation runs from, and the timezone each one keeps.',
      breadcrumbs: [{ label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE }, { label: 'Branches' }],
    },
  },
  {
    path: `${ORGANISATION_ROUTES.BRANCHES}/:branchId`,
    element: <BranchDetailPage />,
    handle: {
      title: 'Branch',
      description: 'One branch, with the departments and locations that belong to it.',
      breadcrumbs: [
        { label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE },
        { label: 'Branches', to: ORGANISATION_ROUTES.BRANCHES },
        { label: 'Branch' },
      ],
    },
  },
  {
    path: ORGANISATION_ROUTES.DEPARTMENTS,
    element: <DepartmentsPage />,
    handle: {
      title: 'Departments',
      description: 'The department tree inside each branch, including cost centres.',
      breadcrumbs: [
        { label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE },
        { label: 'Departments' },
      ],
    },
  },
  {
    path: `${ORGANISATION_ROUTES.DEPARTMENTS}/:departmentId`,
    element: <DepartmentDetailPage />,
    handle: {
      title: 'Department',
      description: 'One department, its place in the tree and the headcount it owns.',
      breadcrumbs: [
        { label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE },
        { label: 'Departments', to: ORGANISATION_ROUTES.DEPARTMENTS },
        { label: 'Department' },
      ],
    },
  },
  {
    path: ORGANISATION_ROUTES.LOCATIONS,
    element: <LocationsPage />,
    handle: {
      title: 'Locations',
      description: 'The physical hierarchy inside each branch, from a site to a single desk.',
      breadcrumbs: [{ label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE }, { label: 'Locations' }],
    },
  },
  {
    path: `${ORGANISATION_ROUTES.LOCATIONS}/:locationId`,
    element: <LocationDetailPage />,
    handle: {
      title: 'Location',
      description: 'One place in the physical hierarchy, with its address and capacity.',
      breadcrumbs: [
        { label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE },
        { label: 'Locations', to: ORGANISATION_ROUTES.LOCATIONS },
        { label: 'Location' },
      ],
    },
  },
  {
    path: ORGANISATION_ROUTES.DESIGNATIONS,
    element: <DesignationsPage />,
    handle: {
      title: 'Designations',
      description: 'Job titles with a grade and a job family.',
      breadcrumbs: [
        { label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE },
        { label: 'Designations' },
      ],
    },
  },
  {
    path: `${ORGANISATION_ROUTES.DESIGNATIONS}/:designationId`,
    element: <DesignationDetailPage />,
    handle: {
      title: 'Designation',
      description: 'One job title, and the positions built from it.',
      breadcrumbs: [
        { label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE },
        { label: 'Designations', to: ORGANISATION_ROUTES.DESIGNATIONS },
        { label: 'Designation' },
      ],
    },
  },
  {
    path: ORGANISATION_ROUTES.POSITIONS,
    element: <PositionsPage />,
    handle: {
      title: 'Positions',
      description: 'Approved headcount slots, and who reports to whom.',
      breadcrumbs: [{ label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE }, { label: 'Positions' }],
    },
  },
  {
    path: `${ORGANISATION_ROUTES.POSITIONS}/:positionId`,
    element: <PositionDetailPage />,
    handle: {
      title: 'Position',
      description: 'One headcount slot, its department, its designation and its reporting line.',
      breadcrumbs: [
        { label: 'Organisation', to: ORGANISATION_ROUTES.PROFILE },
        { label: 'Positions', to: ORGANISATION_ROUTES.POSITIONS },
        { label: 'Position' },
      ],
    },
  },
]

export default organisationRoutes
