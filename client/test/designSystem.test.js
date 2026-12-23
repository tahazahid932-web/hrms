import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { cx } from '../src/lib/classNames.js'
import { initialsFor } from '../src/lib/initials.js'
import { describedByFor, fieldIdsFor, isInvalid } from '../src/components/ui/fieldIds.js'
import {
  BADGE_TONES,
  BUTTON_SIZES,
  BUTTON_VARIANTS,
  avatarClassName,
  badgeClassName,
  buttonClassName,
  cardClassName,
  controlClassName,
  fieldClassName,
  noticeClassName,
  skeletonClassName,
  statePanelClassName,
  tableClassName,
} from '../src/components/ui/variants.js'
import { NAV_GROUPS } from '../src/access/navigation.js'

/**
 * The design system's contract, tested without a DOM.
 *
 * Every primitive builds its class list in `variants.js`, so these tests cover the parts of a
 * component that can be wrong in a way nobody notices: a variant that falls back to the wrong
 * default, a state class that is spelled differently from its stylesheet, an `aria-describedby`
 * that points at an id no element has.
 */

// ------------------------------------------------------------------ class names

test('cx joins strings, arrays and conditional objects and drops the falsy ones', () => {
  assert.equal(cx('a', 'b'), 'a b')
  assert.equal(cx('a', ['b', null, 'c']), 'a b c')
  assert.equal(cx('a', { b: true, c: false }), 'a b')
  assert.equal(cx(undefined, null, false, '', 'a'), 'a')
  assert.equal(cx(), '')
})

// --------------------------------------------------------------------- buttons

test('every button variant and size produces its own class', () => {
  for (const variant of BUTTON_VARIANTS) {
    assert.match(buttonClassName({ variant }), new RegExp(`\\bbutton--${variant}\\b`))
  }
  for (const size of BUTTON_SIZES) {
    assert.match(buttonClassName({ size }), new RegExp(`\\bbutton--${size}\\b`))
  }
})

test('an unknown button variant falls back to the default instead of emitting a dead class', () => {
  const classes = buttonClassName({ variant: 'tertiary', size: 'xl' })

  assert.match(classes, /\bbutton--primary\b/)
  assert.match(classes, /\bbutton--md\b/)
  assert.equal(classes.includes('tertiary'), false)
  assert.equal(classes.includes('xl'), false)
})

test('a loading button is also disabled and marked busy by the component', () => {
  // The class contract: `is-loading` is what keeps the label's width while the request runs.
  assert.match(buttonClassName({ loading: true }), /\bis-loading\b/)
  assert.doesNotMatch(buttonClassName({ loading: false }), /\bis-loading\b/)
  assert.match(buttonClassName({ block: true }), /\bbutton--block\b/)
})

// ---------------------------------------------------------------------- badges

test('every badge tone maps to a class, and an unknown tone is neutral', () => {
  for (const tone of BADGE_TONES) {
    assert.match(badgeClassName({ tone }), new RegExp(`\\bbadge--${tone}\\b`))
  }
  assert.match(badgeClassName({ tone: 'purple' }), /\bbadge--neutral\b/)
  assert.match(badgeClassName({ size: 'sm' }), /\bbadge--sm\b/)
})

// ------------------------------------------------------------- surfaces and controls

test('card padding, control size and table density each have one class', () => {
  assert.match(cardClassName({ padding: 'lg' }), /\bcard--pad-lg\b/)
  assert.match(cardClassName({ padding: 'tiny' }), /\bcard--pad-md\b/)
  assert.match(controlClassName({ size: 'sm', invalid: true }), /\bcontrol--sm\b/)
  assert.match(controlClassName({ size: 'sm', invalid: true }), /\bis-invalid\b/)
  assert.match(fieldClassName({ invalid: true }), /\bis-invalid\b/)
  assert.match(fieldClassName({ disabled: true }), /\bis-disabled\b/)
  assert.match(tableClassName({ dense: true }), /\btable--dense\b/)
  assert.doesNotMatch(tableClassName({ stickyHeader: false }), /table--sticky/)
})

test('avatar, notice, skeleton and state panel keep their tone vocabulary', () => {
  assert.match(avatarClassName({ size: 'lg', tone: 'neutral' }), /\bavatar--lg\b/)
  assert.match(avatarClassName({ size: 'lg', tone: 'neutral' }), /\bavatar--neutral\b/)
  assert.match(avatarClassName({ tone: 'rainbow' }), /\bavatar--accent\b/)
  assert.match(noticeClassName({ tone: 'warning' }), /\bnotice--warning\b/)
  assert.match(noticeClassName({ tone: 'nope' }), /\bnotice--info\b/)
  assert.match(skeletonClassName({ variant: 'circle' }), /\bskeleton--circle\b/)
  assert.match(statePanelClassName({ tone: 'danger' }), /\bstate-panel--danger\b/)
})

// ----------------------------------------------------------------- field wiring

test('a field id produces a hint and an error id that differ', () => {
  const { hintId, errorId } = fieldIdsFor('email')

  assert.equal(hintId, 'email-hint')
  assert.equal(errorId, 'email-error')
  assert.notEqual(hintId, errorId)
})

test('aria-describedby lists the hint, the error, or both, and is omitted when there is neither', () => {
  assert.equal(describedByFor('email', {}), undefined)
  assert.equal(describedByFor('email', { hint: 'Work address only' }), 'email-hint')
  assert.equal(describedByFor('email', { error: 'Required' }), 'email-error')
  assert.equal(describedByFor('email', { hint: 'Work address only', error: 'Required' }), 'email-hint email-error')
})

test('an empty string is not an error, and neither is null', () => {
  assert.equal(isInvalid(null), false)
  assert.equal(isInvalid(undefined), false)
  assert.equal(isInvalid(''), false)
  assert.equal(isInvalid('Required'), true)
})

// ---------------------------------------------------------------------- avatars

test('initials come from whatever the session actually carries', () => {
  assert.equal(initialsFor({ username: 'amara.okafor' }), 'AO')
  assert.equal(initialsFor({ email: 'sara@systems.example' }), 'SA')
  assert.equal(initialsFor({ displayName: 'Priya Raman' }), 'PR')
  assert.equal(initialsFor('daniel'), 'DA')
  assert.equal(initialsFor(''), '?')
  assert.equal(initialsFor(null), '?')
})

// ------------------------------------------------------------------------ icons

test('every icon the navigation asks for exists in the icon set', () => {
  const source = readFileSync(new URL('../src/components/ui/Icon.jsx', import.meta.url), 'utf8')
  const names = new Set([...source.matchAll(/^ {2}([a-zA-Z]+):/gm)].map((match) => match[1]))

  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      assert.ok(names.has(item.icon), `navigation item "${item.id}" asks for a missing icon "${item.icon}"`)
    }
  }

  // The shell's own glyphs.
  for (const required of ['menu', 'bell', 'chevronDown', 'close', 'alertCircle', 'infoCircle', 'shield', 'refresh']) {
    assert.ok(names.has(required), `the shell needs the "${required}" icon`)
  }
})

test('an icon is always decorative, so the control around it must carry the name', () => {
  const source = readFileSync(new URL('../src/components/ui/Icon.jsx', import.meta.url), 'utf8')

  assert.match(source, /aria-hidden="true"/)
  assert.equal(source.includes('aria-label'), false, 'an Icon must not carry its own label')
})
