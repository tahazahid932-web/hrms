import { Suspense, lazy } from 'react'

/**
 * The design-system gallery.
 *
 * It exists to review the primitives in every state without hunting through screens, which is the
 * exit criterion recorded for Phase 1 of the roadmap. It is built only in development: the
 * conditional `import()` means a production bundle contains neither the route nor its code, and
 * nothing in the application links to it.
 */
const UiGallery = import.meta.env.DEV
  ? lazy(() => import('../../modules/dev/UiGallery.jsx'))
  : null

export const devRoutes =
  UiGallery === null
    ? []
    : [
        {
          path: '/__ui',
          element: (
            <Suspense fallback={<p className="gallery__loading">Loading the gallery…</p>}>
              <UiGallery />
            </Suspense>
          ),
          handle: { title: 'Design system gallery' },
        },
      ]
