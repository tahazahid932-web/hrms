/**
 * The page's content column.
 *
 * Contract
 * - props: `width` ('default' | 'wide' | 'narrow'), `className`, `children`.
 * - `default` is the reading width used by every module; `wide` is for a table that needs the room;
 *   `narrow` is for a form or a single card that would look lost across a 1440 px canvas.
 * - the shell already centres content and caps its width; this container is for the cases inside a
 *   page where a section needs a different measure.
 */
function PageContainer({ width = 'default', className = '', children, ...rest }) {
  return (
    <div className={`page-container page-container--${width} ${className}`.trim()} {...rest}>
      {children}
    </div>
  )
}

export default PageContainer
