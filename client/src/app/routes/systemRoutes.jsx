import NotFoundPage from '../../modules/system/NotFoundPage.jsx'

/** Anything the router does not recognise. Rendered inside the shell when signed in. */
export const notFoundRoute = {
  path: '*',
  element: <NotFoundPage />,
  handle: {
    title: 'Page not found',
    description: 'The address you followed is not part of this build.',
    breadcrumbs: [{ label: 'Not found' }],
  },
}
