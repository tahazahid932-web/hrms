import { initialsFor } from '../../lib/initials.js'
import { avatarClassName } from './variants.js'

/**
 * A person's initials in a circle.
 *
 * Contract
 * - `name` is used for the initials and for the accessible label; `initials` overrides the derivation.
 * - there is no image support yet: the API has no photo endpoint (mapping §12), so a picture would be
 *   a promise the product cannot keep.
 * - decorative by default (`aria-hidden`), because the name is always rendered next to it in the
 *   places this is used; pass `label` where it stands alone.
 */
function Avatar({ name = '', initials = null, size = 'md', tone = 'accent', label = null, className = '' }) {
  const text = initials ?? initialsFor(name)

  return (
    <span
      className={avatarClassName({ size, tone, className })}
      aria-hidden={label === null ? 'true' : undefined}
      aria-label={label ?? undefined}
      title={label ?? undefined}
    >
      {text}
    </span>
  )
}

export default Avatar
