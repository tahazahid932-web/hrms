import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_PAGE_SIZE,
  listResourceKey,
  pickFilters,
  MAX_PAGE_SIZE,
  QueryError,
  buildListQuery,
  listKey,
  paginationView,
  readListQuery,
  requireValue,
  serialiseQuery,
  writeListQuery,
} from '../src/lib/query.js'
import { invalidates } from '../src/lib/invalidation.js'

/**
 * The query string, against the server's own rules.
 *
 * The server parses pagination with `parseListQuery` (page from 1, pageSize 1–100, 20 by default),
 * sorting with `parseSortQuery` (an allowlisted `sort` and an `order` of asc|desc) and filters with
 * an explicit rule per field. These tests hold the client to that contract: what it must send, what
 * it must never send, and what it must refuse to build.
 */

// ------------------------------------------------------------------- serialising

test('unset values are absent from the string, never empty', () => {
  assert.equal(serialiseQuery({ q: undefined, status: null, departmentId: '' }), '')
  assert.equal(serialiseQuery({ status: 'PENDING', q: '' }), 'status=PENDING')
})

test('booleans are true/false, which is what the server parses', () => {
  assert.equal(serialiseQuery({ isActive: true, isBookable: false }), 'isActive=true&isBookable=false')
})

test('integers are sent as digits and a non-integer is refused', () => {
  assert.equal(serialiseQuery({ page: 2, pageSize: 50 }), 'page=2&pageSize=50')
  assert.throws(() => serialiseQuery({ page: 1.5 }), QueryError)
})

test('a Date is refused rather than serialised with a time and a zone', () => {
  assert.throws(() => serialiseQuery({ from: new Date('2026-01-05T00:00:00Z') }), QueryError)
  assert.equal(serialiseQuery({ from: '2026-01-05' }), 'from=2026-01-05')
})

test('values are trimmed, and a value that is only whitespace is omitted', () => {
  assert.equal(serialiseQuery({ q: '  Ada  ', status: '   ' }), 'q=Ada')
})

test('the order of the parameters is the order they were given in', () => {
  assert.equal(serialiseQuery({ b: '2', a: '1' }), 'b=2&a=1')
})

// ------------------------------------------------------------------- list queries

test('a list query carries the filters, the page and the size, in that order', () => {
  const query = buildListQuery({
    filters: { status: 'APPROVED', departmentId: 'd-1' },
    page: 3,
    pageSize: 50,
  })

  assert.equal(query, '?status=APPROVED&departmentId=d-1&page=3&pageSize=50')
})

test('an empty list query is the bare path', () => {
  assert.equal(buildListQuery(), '')
  assert.equal(buildListQuery({ filters: {}, page: null, pageSize: null }), '')
})

test('page one and the default size are sent when the caller names them, and left out when not', () => {
  assert.equal(buildListQuery({ page: 1 }), '?page=1')
  assert.equal(buildListQuery({ pageSize: DEFAULT_PAGE_SIZE }), `?pageSize=${DEFAULT_PAGE_SIZE}`)
})

test('a page size outside 1–100 is refused instead of silently clamped', () => {
  assert.throws(() => buildListQuery({ pageSize: 0 }), QueryError)
  assert.throws(() => buildListQuery({ pageSize: MAX_PAGE_SIZE + 1 }), QueryError)
  assert.throws(() => buildListQuery({ page: 0 }), QueryError)
  assert.equal(buildListQuery({ pageSize: MAX_PAGE_SIZE }), `?pageSize=${MAX_PAGE_SIZE}`)
})

test('a sort column must be on the endpoint’s allowlist', () => {
  const sortable = ['employeeNumber', 'lastName']

  assert.equal(buildListQuery({ sort: 'lastName', order: 'desc', sortable }), '?sort=lastName&order=desc')
  assert.throws(() => buildListQuery({ sort: 'salary', sortable }), QueryError)
  assert.throws(() => buildListQuery({ sort: 'lastName' }), QueryError, 'an endpoint that cannot sort')
})

test('the direction must be asc or desc', () => {
  assert.throws(() => buildListQuery({ sort: 'name', order: 'up', sortable: ['name'] }), QueryError)
})

// ------------------------------------------------------------------- reading the URL

test('a clean URL reads as page one with the default size and no filters', () => {
  assert.deepEqual(readListQuery('', { filterKeys: ['status'] }), {
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    sort: null,
    order: null,
    filters: {},
  })
})

test('the URL is read back the way it was written', () => {
  const query = buildListQuery({ filters: { status: 'PENDING' }, page: 2, pageSize: 50, sort: 'createdAt', order: 'desc', sortable: ['createdAt'] })
  const read = readListQuery(query, { filterKeys: ['status'], sortable: ['createdAt'] })

  assert.deepEqual(read, {
    page: 2,
    pageSize: 50,
    sort: 'createdAt',
    order: 'desc',
    filters: { status: 'PENDING' },
  })
})

test('junk in a hand-edited URL opens page one rather than failing', () => {
  const read = readListQuery('?page=abc&pageSize=99999&sort=salary&order=sideways', {
    sortable: ['createdAt'],
  })

  assert.equal(read.page, 1)
  assert.equal(read.pageSize, MAX_PAGE_SIZE)
  assert.equal(read.sort, null)
  assert.equal(read.order, null, 'an order without a sort has nothing to order')
})

test('a sort that is in the allowlist but has no order defaults to ascending, as the server does', () => {
  assert.equal(readListQuery('?sort=createdAt', { sortable: ['createdAt'] }).order, 'asc')
})

test('only the declared filter keys are read out of the URL', () => {
  const read = readListQuery('?status=PENDING&redirect=https://evil.test', { filterKeys: ['status'] })

  assert.deepEqual(read.filters, { status: 'PENDING' })
})

// ------------------------------------------------------------------- writing the URL

test('writing a filter replaces the previous value and keeps unrelated parameters', () => {
  const written = writeListQuery('?status=PENDING&tab=history&page=4', {
    filters: { status: 'APPROVED' },
    filterKeys: ['status'],
  })
  const params = new URLSearchParams(written)

  assert.equal(params.getAll('status').length, 1, 'the old value is replaced, not appended')
  assert.equal(params.get('status'), 'APPROVED')
  assert.equal(params.get('tab'), 'history')
  assert.equal(params.get('page'), '4')
})

test('a cleared filter is removed from the URL', () => {
  assert.equal(writeListQuery('?status=PENDING', { filters: { status: null }, filterKeys: ['status'] }), '')
})

test('page one and the default size are removed rather than written', () => {
  assert.equal(writeListQuery('?page=3&pageSize=50', { page: 1, pageSize: DEFAULT_PAGE_SIZE }), '')
})

test('sorting writes a column and a direction, and clearing it removes both', () => {
  assert.equal(writeListQuery('', { sort: 'lastName', order: 'desc' }), 'sort=lastName&order=desc')
  assert.equal(writeListQuery('?sort=lastName&order=desc', { sort: null, order: null }), '')
})

test('a boolean filter is written the way the server parses it', () => {
  assert.equal(writeListQuery('', { filters: { isActive: false } }), 'isActive=false')
})

// ------------------------------------------------------------------- identity

test('two states asking for the same rows have the same key, and any change makes a new one', () => {
  const base = { page: 1, pageSize: DEFAULT_PAGE_SIZE, sort: null, order: null, filters: { status: 'PENDING' } }

  assert.equal(listKey(base), listKey({ ...base }))
  assert.notEqual(listKey(base), listKey({ ...base, page: 2 }))
  assert.notEqual(listKey(base), listKey({ ...base, filters: { status: 'APPROVED' } }))
  assert.notEqual(listKey(base), listKey({ ...base, sort: 'createdAt', order: 'asc' }))
})

test('the read state and the written URL produce the same key', () => {
  for (const search of ['', '?page=2', '?status=PENDING&page=3&sort=createdAt&order=desc']) {
    const read = readListQuery(search, { filterKeys: ['status'], sortable: ['createdAt'] })
    const written = writeListQuery('', read)

    assert.equal(listKey(readListQuery(written, { filterKeys: ['status'], sortable: ['createdAt'] })), listKey(read), search)
  }
})

// ------------------------------------------------------------------- pagination view

test('the pagination block decides the controls, trusting the server’s own counts', () => {
  assert.deepEqual(paginationView({ page: 2, pageSize: 20, total: 45, totalPages: 3 }), {
    page: 2,
    pageSize: 20,
    total: 45,
    totalPages: 3,
    hasPrevious: true,
    hasNext: true,
  })

  assert.equal(paginationView({ page: 3, pageSize: 20, total: 45, totalPages: 3 }).hasNext, false)
  assert.equal(paginationView({ page: 1, pageSize: 20, total: 0, totalPages: 0 }).hasNext, false)
})

test('a missing pagination block is an empty first page, not an error', () => {
  assert.deepEqual(paginationView(null), {
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    total: 0,
    totalPages: 0,
    hasPrevious: false,
    hasNext: false,
  })
})

test('totalPages is derived only when the server did not send it', () => {
  assert.equal(paginationView({ page: 1, pageSize: 20, total: 41 }).totalPages, 3)
})

// ------------------------------------------------------------------- required values

test('a required value fails in the client, before a request is built', () => {
  assert.throws(() => requireValue(undefined, 'employeeId'), QueryError)
  assert.throws(() => requireValue('', 'from'), QueryError)
  assert.equal(requireValue('e-1', 'employeeId'), 'e-1')
})

test('a list’s resource key sits inside its resource’s invalidation subtree', () => {
  const query = { page: 2, pageSize: 20, sort: 'lastName', order: 'asc', filters: { q: 'ana' } }
  const key = listResourceKey('employees', query)

  assert.equal(key, `employees:list?q=ana&page=2&sort=lastName&order=asc`)

  // The registry matches on `:` segments, so the separator is the whole point: a bump of
  // `employees` must reach this key, and a bump of a sibling resource must not.
  assert.equal(invalidates(key, 'employees'), true)
  assert.equal(invalidates(key, 'employees:detail:e-1'), false)
  assert.equal(invalidates(key, 'leave:requests'), false)

  // Two different pages are two different reads, so they settle independently.
  assert.notEqual(key, listResourceKey('employees', { ...query, page: 3 }))

  // A list of a nested resource keeps its own subtree.
  assert.equal(invalidates(listResourceKey('leave:requests', {}), 'leave:requests'), true)
  assert.equal(invalidates(listResourceKey('leave:requests', {}), 'leave'), true)
})

test('a filter allowlist drops what its endpoint does not read, and says “nothing” honestly', () => {
  const allowed = ['status', 'employeeId']

  assert.deepEqual(pickFilters({ status: 'PENDING', employeeId: 'e-1', page: 2 }, allowed), {
    status: 'PENDING',
    employeeId: 'e-1',
  })
  assert.equal(pickFilters({ sort: 'name' }, allowed), undefined, 'nothing left is not an empty filter object')
  assert.equal(pickFilters({}, allowed), undefined)
  assert.equal(pickFilters(undefined, allowed), undefined)
  assert.equal(pickFilters(null, allowed), undefined)
  assert.equal(pickFilters('status=PENDING', allowed), undefined, 'a string is not a filter object')
  assert.deepEqual(pickFilters({ status: undefined }, allowed), { status: undefined }, 'an explicit key is the caller’s decision')
})
