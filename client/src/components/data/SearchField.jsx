import { useEffect, useRef, useState } from 'react'
import TextField from '../ui/TextField.jsx'
import { createDebouncer } from '../../lib/debounce.js'

/**
 * A search box that commits a pause, not a keystroke.
 *
 * Contract
 * - props: `value` (the committed text, from the URL), `onCommit` (called with the next text),
 *   `label`, `placeholder`, `delay` (milliseconds), `disabled`.
 * - typing updates a local copy immediately and calls `onCommit` once the typist pauses, so the URL
 *   carries one address per search rather than one per character, and the browser's back button
 *   steps through searches instead of letters.
 * - Enter and blur flush the wait: somebody who typed and pressed Enter must not wait 300ms for the
 *   request they asked for, and somebody who clicked straight into the table should not lose it.
 * - an outside change (the Back button, "Clear filters") wins: the box follows `value` whenever it
 *   changes without this component having asked for it.
 * - it is a `<form role="search">`, so Enter submits and a screen reader announces the landmark.
 */
function SearchField({
  value,
  onCommit,
  label = 'Search',
  placeholder = 'Search',
  delay = 300,
  disabled = false,
  className = '',
}) {
  const [text, setText] = useState(value ?? '')
  const commitRef = useRef(onCommit)
  const lastCommittedRef = useRef(value ?? '')

  const debouncerRef = useRef(null)

  useEffect(() => {
    commitRef.current = onCommit
  }, [onCommit])

  useEffect(() => {
    debouncerRef.current = createDebouncer({
      delay,
      onFire: (next) => {
        lastCommittedRef.current = next
        commitRef.current(next)
      },
    })

    return () => {
      debouncerRef.current?.cancel()
      debouncerRef.current = null
    }
  }, [delay])

  useEffect(() => {
    const committed = value ?? ''
    if (committed === lastCommittedRef.current) return
    lastCommittedRef.current = committed
    debouncerRef.current?.cancel()
    setText(committed)
  }, [value])

  const onChange = (event) => {
    const next = event.target.value
    setText(next)
    debouncerRef.current?.push(next)
  }

  const flush = () => debouncerRef.current?.flush()

  return (
    <form
      className={`toolbar-search ${className}`.trim()}
      role="search"
      onSubmit={(event) => {
        event.preventDefault()
        flush()
      }}
    >
      <TextField
        type="search"
        label={label}
        labelHidden
        placeholder={placeholder}
        leadingIcon="search"
        value={text}
        onChange={onChange}
        onBlur={flush}
        disabled={disabled}
        autoComplete="off"
      />
    </form>
  )
}

export default SearchField
