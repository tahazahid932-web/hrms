import { RouterProvider } from 'react-router-dom'
import { router } from './app/router.jsx'
import AppProviders from './app/providers/AppProviders.jsx'

/** The application: the provider stack around the router, and nothing else. */
function App() {
  return (
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  )
}

export default App
