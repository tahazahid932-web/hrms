/**
 * The closed list of fields a profile change request may name, and its labels.
 *
 * This is a **copy** of `server/src/validation/profileChange.validation.js` — the server owns the
 * allowlist, and a request naming anything outside it is refused before a query runs. The client
 * needs the same list for one reason only: the review queue's `fieldKey` filter must offer the keys
 * the endpoint accepts, and no endpoint publishes that catalogue to an administrator (the ESS
 * `options` route is ownership-based, so a reviewer without an employee record cannot call it, and
 * an administrative screen must not read a self-service route).
 *
 * `test/peopleProfileChanges.test.js` imports the server module and fails when the two disagree —
 * key added, key removed, key renamed or label reworded. Change both or neither.
 */

/** The field keys, in the server's order, which is also the order the filter reads in. */
export const PROFILE_CHANGE_FIELD_KEYS = Object.freeze([
  'PERSONAL_PHONE',
  'PERSONAL_EMAIL',
  'ADDRESS_LINE1',
  'ADDRESS_LINE2',
  'ADDRESS_CITY',
  'ADDRESS_STATE',
  'ADDRESS_POSTAL_CODE',
  'ADDRESS_COUNTRY',
  'EMERGENCY_CONTACT_NAME',
  'EMERGENCY_CONTACT_RELATIONSHIP',
  'EMERGENCY_CONTACT_PHONE',
])

/** The label the server itself prints, so the filter and the table cannot word a field differently. */
export const PROFILE_CHANGE_FIELD_LABELS = Object.freeze({
  PERSONAL_PHONE: 'Personal phone number',
  PERSONAL_EMAIL: 'Personal email address',
  ADDRESS_LINE1: 'Address line 1',
  ADDRESS_LINE2: 'Address line 2',
  ADDRESS_CITY: 'City',
  ADDRESS_STATE: 'State or region',
  ADDRESS_POSTAL_CODE: 'Postal code',
  ADDRESS_COUNTRY: 'Country',
  EMERGENCY_CONTACT_NAME: 'Emergency contact name',
  EMERGENCY_CONTACT_RELATIONSHIP: 'Emergency contact relationship',
  EMERGENCY_CONTACT_PHONE: 'Emergency contact phone number',
})

/** The request statuses: the server's enum, with the words the badge prints. */
export const PROFILE_CHANGE_STATUS_LABELS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
})

/**
 * The tone each status carries. Colour reinforces the word and never replaces it, and `PENDING` is
 * `info` rather than `warning`: a waiting request is work, not a fault.
 */
export const PROFILE_CHANGE_STATUS_TONES = Object.freeze({
  PENDING: 'info',
  APPROVED: 'success',
  REJECTED: 'neutral',
})

export default {
  PROFILE_CHANGE_FIELD_KEYS,
  PROFILE_CHANGE_FIELD_LABELS,
  PROFILE_CHANGE_STATUS_LABELS,
  PROFILE_CHANGE_STATUS_TONES,
}
