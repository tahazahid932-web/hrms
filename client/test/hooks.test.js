import assert from 'node:assert/strict'
import test from 'node:test'
import * as useList from '../src/hooks/useList.js'
import * as useMutation from '../src/hooks/useMutation.js'
import * as useResource from '../src/hooks/useResource.js'

/**
 * The three data-layer hooks load, and each default export is the named one.
 *
 * There is no renderer in this project (no Jest, no testing-library), so a hook cannot be mounted
 * here and this file does not pretend otherwise: every rule the hooks enforce — the five statuses,
 * the superseded-request ticket, the single-flight gate, the invalidation keys — is a function in
 * `src/lib/` with its own tests, and the hook is the two-line binding around it. What this file
 * catches is the class of defect those tests cannot see: a hook whose import no longer resolves, or
 * whose default export drifted away from its named one.
 */

test('the data-layer hooks import without a DOM', () => {
  assert.equal(typeof useResource.useResource, 'function')
  assert.equal(typeof useList.useList, 'function')
  assert.equal(typeof useMutation.useMutation, 'function')
})

test('each hook’s default export is its named export', () => {
  assert.equal(useResource.default, useResource.useResource)
  assert.equal(useList.default, useList.useList)
  assert.equal(useMutation.default, useMutation.useMutation)
})
