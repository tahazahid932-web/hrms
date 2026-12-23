/**
 * Initials for an avatar.
 *
 * Derived from whatever the session actually carries: a display name when one exists, otherwise
 * the username, otherwise the email local part. Two parts give two letters ("amara.okafor" →
 * "AO"), one part gives one letter capped at two ("amara" → "AM"), and nothing gives "?" so the
 * avatar never renders empty space.
 */
export function initialsFor(source) {
  const raw =
    typeof source === 'string'
      ? source
      : (source?.displayName ?? source?.name ?? source?.username ?? source?.email?.split('@')[0] ?? '')

  if (typeof raw !== 'string') return '?'

  const cleaned = raw.trim().replace(/@.*$/, '')
  if (cleaned === '') return '?'

  const parts = cleaned.split(/[.\s_-]+/).filter(Boolean)

  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase()
  }

  const single = parts[0] ?? cleaned
  return single.slice(0, 2).toUpperCase()
}

export default initialsFor
