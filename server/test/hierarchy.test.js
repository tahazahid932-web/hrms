import assert from 'node:assert/strict'
import test from 'node:test'
import { ConflictError } from '../src/utils/AppError.js'
import {
  assertNoCycle,
  depthOf,
  subtreeHeight,
  walkAncestors,
} from '../src/services/hierarchy.js'

/** Build a `getParentId` from a parent map: `{ a: 'b' }` means "a's parent is b". */
function parents(map) {
  return async (id) => map[id] ?? null
}

/** Build a `getChildIds` from a parent map. */
function children(map) {
  return async (id) => Object.entries(map).filter(([, parent]) => parent === id).map(([child]) => child)
}

test('walkAncestors returns ancestors nearest first and stops at the root', async () => {
  const ancestors = await walkAncestors('c', parents({ c: 'b', b: 'a' }))
  assert.deepEqual(ancestors, ['b', 'a'])
})

test('walkAncestors returns an empty list for a root', async () => {
  assert.deepEqual(await walkAncestors('root', parents({})), [])
})

test('walkAncestors refuses to loop on a cycle', async () => {
  await assert.rejects(
    () => walkAncestors('a', parents({ a: 'b', b: 'a' })),
    (error) => error instanceof ConflictError && /cycle/.test(error.message),
  )
})

test('walkAncestors stops at the defensive traversal bound', async () => {
  const chain = {}
  for (let index = 0; index < 20; index += 1) chain[`n${index}`] = `n${index + 1}`

  await assert.rejects(
    () => walkAncestors('n0', parents(chain), { maxNodes: 5 }),
    (error) => error instanceof ConflictError && /too deep/.test(error.message),
  )
})

test('depthOf counts the root as depth 1', async () => {
  const map = { c: 'b', b: 'a' }

  assert.equal(await depthOf('a', parents(map)), 1)
  assert.equal(await depthOf('b', parents(map)), 2)
  assert.equal(await depthOf('c', parents(map)), 3)
})

test('subtreeHeight measures edges to the deepest descendant', async () => {
  const map = { b: 'a', c: 'b', d: 'a' }

  assert.equal(await subtreeHeight('c', children(map)), 0)
  assert.equal(await subtreeHeight('b', children(map)), 1)
  assert.equal(await subtreeHeight('a', children(map)), 2)
})

test('subtreeHeight does not loop on a cycle in the stored data', async () => {
  const map = { a: 'b', b: 'a' }
  assert.equal(await subtreeHeight('a', children(map)), 1)
})

test('assertNoCycle rejects a node as its own parent', async () => {
  await assert.rejects(
    () => assertNoCycle('a', 'a', parents({}), 'Department'),
    (error) => error instanceof ConflictError && /its own parent/.test(error.message),
  )
})

test('assertNoCycle rejects a move under an existing descendant', async () => {
  const map = { b: 'a', c: 'b' }

  await assert.rejects(
    () => assertNoCycle('a', 'c', parents(map), 'Department'),
    (error) => error instanceof ConflictError && /would contain a cycle/.test(error.message),
  )
})

test('assertNoCycle allows a valid parent and a root assignment', async () => {
  const map = { b: 'a' }

  await assertNoCycle('c', 'b', parents(map), 'Department')
  await assertNoCycle('c', null, parents(map), 'Department')
})
