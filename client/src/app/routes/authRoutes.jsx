import { RedirectIfAuthenticated, RequirePasswordChange } from '../../auth/guards.jsx'
import ChangePasswordPage from '../../modules/auth/ChangePasswordPage.jsx'
import LoginPage from '../../modules/auth/LoginPage.jsx'

/**
 * The two screens that exist for a session in a particular state.
 *
 * - `RedirectIfAuthenticated` — the sign-in screen, for a visitor without a usable session.
 * - `RequirePasswordChange` — the mandatory change screen, for an account that still owes one.
 *
 * The rules themselves live in `auth/session.js` and are tested there; these entries only bind them
 * to paths.
 */
export const authRoutes = [
  {
    element: <RedirectIfAuthenticated />,
    children: [{ path: '/login', element: <LoginPage />, handle: { title: 'Sign in' } }],
  },
  {
    element: <RequirePasswordChange />,
    children: [
      { path: '/change-password', element: <ChangePasswordPage />, handle: { title: 'Change password' } },
    ],
  },
]
