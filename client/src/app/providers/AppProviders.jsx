import AuthProvider from './AuthProvider.jsx'
import CapabilityProvider from './CapabilityProvider.jsx'
import ToastProvider from './ToastProvider.jsx'

/**
 * The provider stack, in the only order that works.
 *
 * - `AuthProvider` answers "who is signed in";
 * - `CapabilityProvider` reads that answer to derive what the session may do and whether it owns an
 *   employee record — it cannot run before the session exists;
 * - `ToastProvider` is independent of both, but sits inside them so a toast raised while signing out
 *   is still rendered.
 *
 * There is no store, no cache and no query library: each screen owns its data, as §4.8 of the
 * architecture document requires.
 */
export function AppProviders({ children }) {
  return (
    <AuthProvider>
      <CapabilityProvider>
        <ToastProvider>{children}</ToastProvider>
      </CapabilityProvider>
    </AuthProvider>
  )
}

export default AppProviders
