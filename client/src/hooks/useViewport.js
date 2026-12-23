import { useEffect, useState } from 'react'
import { VIEWPORT, viewportFor } from '../components/layout/shellState.js'

/**
 * The current breakpoint as state.
 *
 * The shell needs to know which behaviour it is in — a rail on a desktop, a drawer below it — and
 * that is a different question from "does this CSS media query match". Resizing the window while a
 * drawer is open must not leave the drawer in a state the layout cannot show, so the answer is a
 * single value derived from the width and updated on resize.
 */
export function useViewport() {
  const [viewport, setViewport] = useState(() => {
    if (typeof window === 'undefined') return VIEWPORT.DESKTOP
    return viewportFor(window.innerWidth)
  })

  useEffect(() => {
    if (typeof window === 'undefined') return undefined

    const onResize = () => setViewport(viewportFor(window.innerWidth))
    window.addEventListener('resize', onResize)
    onResize()

    return () => window.removeEventListener('resize', onResize)
  }, [])

  return viewport
}

export default useViewport
