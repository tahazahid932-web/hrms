import LandingPage from '../../modules/public/LandingPage.jsx'

/**
 * Everything reachable without a session.
 *
 * The landing page is the project's entry screen and links to the sign-in form. It is public on
 * purpose: a visitor deciding whether to sign in should not be bounced to a login box before
 * knowing what the product is.
 */
export const publicRoutes = [
  {
    path: '/',
    element: <LandingPage />,
    handle: { title: 'Systems Workforce' },
  },
]
