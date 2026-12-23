import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

/**
 * Every path the client calls exists on the server.
 *
 * The client's API modules are the only place that names an endpoint, and this test reads both sides
 * from source: the `app.use(...)` mounts in `server/src/app.js`, the `router.<verb>('<path>')`
 * registrations in `server/src/routes/*.js`, and the `request(...)` calls in `client/src/api/*.js`.
 *
 * It is a drift guard, not a contract test: it cannot run a handler or check a permission. What it
 * catches is the failure that is otherwise only found by a user — a screen calling
 * `/ess/notifications/unread-count` after someone renamed the route to `/notifications/unread`.
 */

const CLIENT = new URL('../src/', import.meta.url)
const SERVER = new URL('../../server/src/', import.meta.url)

const read = (base, path) => readFileSync(new URL(path, base), 'utf8')

// ------------------------------------------------------------------- scanner

/**
 * Read one string or template literal starting at `start`, following `${ … }` nesting so a template
 * that contains an expression with braces or quotes is read whole.
 *
 * @returns {{ raw: string, end: number }|null} the text between the delimiters, and the index of the
 *   closing delimiter
 */
function readLiteral(source, start) {
  const quote = source[start]
  let index = start + 1
  let depth = 0

  while (index < source.length) {
    const character = source[index]

    if (character === '\\') {
      index += 2
      continue
    }

    if (quote === '`') {
      if (character === '$' && source[index + 1] === '{') {
        depth += 1
        index += 2
        continue
      }
      if (character === '}' && depth > 0) {
        depth -= 1
        index += 1
        continue
      }
      if (character === '`' && depth === 0) {
        return { raw: source.slice(start + 1, index), end: index }
      }
      index += 1
      continue
    }

    if (character === quote) {
      return { raw: source.slice(start + 1, index), end: index }
    }

    index += 1
  }

  return null
}

/** The text of one call, from its `(` to the matching `)`. */
function callText(source, openParen) {
  let index = openParen
  let depth = 0

  while (index < source.length) {
    const character = source[index]

    if (character === '(') {
      depth += 1
      index += 1
      continue
    }

    if (character === ')') {
      depth -= 1
      if (depth === 0) return source.slice(openParen, index + 1)
      index += 1
      continue
    }

    if (character === '`' || character === "'" || character === '"') {
      const literal = readLiteral(source, index)
      index = literal === null ? index + 1 : literal.end + 1
      continue
    }

    index += 1
  }

  return source.slice(openParen)
}

// ------------------------------------------------------------- server routes

/**
 * `createXxxRoutes` → the file that exports it.
 *
 * Taken from `app.js` for the top-level routers and from every route file for the sub-routers, so a
 * nested mount (`router.use('/notifications', createEssNotificationRoutes(...))`) is followed too.
 */
function factoryFiles() {
  const map = new Map()
  const pattern = /import\s*\{\s*(create\w+Routes)\s*\}\s*from\s*'\.\/routes\/([^']+)'/g

  for (const match of read(SERVER, 'app.js').matchAll(pattern)) map.set(match[1], match[2])

  const directory = new URL('routes/', SERVER)
  for (const entry of readdirSync(directory)) {
    if (entry.endsWith('.js') === false) continue
    for (const match of read(directory, entry).matchAll(
      /import\s*\{\s*(create\w+Routes)\s*\}\s*from\s*'\.\/([^']+)'/g,
    )) {
      map.set(match[1], match[2])
    }
  }

  return map
}

/** The prefix each router is mounted under, and the factory that serves it. */
function mounts() {
  const app = read(SERVER, 'app.js')
  const found = []

  for (const chunk of app.split('app.use(').slice(1)) {
    const prefixMatch = chunk.match(/`\$\{env\.apiPrefix\}(\/[^`]*)`|`\$\{env\.apiPrefix\}`/)
    if (prefixMatch === null) continue

    const factory = chunk.slice(0, 400).match(/(create\w+Routes)/)
    if (factory === null) continue

    found.push({ prefix: prefixMatch[1] ?? '', factory: factory[1] })
  }

  return found
}

/**
 * Every route a router reaches, following its own `router.use('<path>', create…Routes(...))` mounts.
 *
 * @param {string} file the route file, relative to `server/src/routes`
 * @param {string} [prefix] the path the caller mounted it under
 * @param {Map<string,string>} files factory → file
 * @param {Set<string>} seen guards against a router that mounts itself
 */
function registrations(file, files, prefix = '', seen = new Set()) {
  const key = `${file}|${prefix}`
  if (seen.has(key)) return []
  seen.add(key)

  const source = read(SERVER, `routes/${file}`)
  const routes = []

  for (const match of source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) {
    routes.push({
      method: match[1].toUpperCase(),
      path: `${prefix}${match[2] === '/' ? '' : match[2]}`,
    })
  }

  for (const chunk of source.split('router.use(').slice(1)) {
    const subPath = chunk.match(/^\s*'([^']+)'/)
    const factory = chunk.slice(0, 400).match(/(create\w+Routes)/)
    if (subPath === null || factory === null) continue

    const nested = files.get(factory[1])
    if (nested === undefined) continue

    routes.push(...registrations(nested, files, `${prefix}${subPath[1]}`, seen))
  }

  return routes
}

/** The full server surface: `[{ method, path }]`, with `/api/v1` attached. */
function serverSurface() {
  const files = factoryFiles()
  const surface = []

  for (const mount of mounts()) {
    const file = files.get(mount.factory)
    if (file === undefined) continue

    for (const route of registrations(file, files)) {
      surface.push({ method: route.method, path: `/api/v1${mount.prefix}${route.path}` })
    }
  }

  return surface
}

// ------------------------------------------------------------- client calls

/**
 * The path a client call targets, with every `${…}` replaced by `:p` and any query tail removed.
 * `queryOf(filters)` builds a query string, not a path segment, so it is not part of the route.
 */
function normalisePath(raw) {
  const withPlaceholders = raw.replace(/\$\{[\s\S]*?\}/g, ':p')
  const [beforeQuery] = withPlaceholders.split('?')

  // A placeholder that follows a character other than `/` is appended to a segment and is a query
  // builder (`/ess/notifications${queryOf(filters)}`), not a path parameter.
  const suffix = beforeQuery.search(/[^/]:p/)
  const path = suffix === -1 ? beforeQuery : beforeQuery.slice(0, suffix + 1)
  const trimmed = path.replace(/\/+$/, '')

  return trimmed === '' ? '/' : trimmed
}

/** The API modules and the path and method each call uses. */
function clientCalls() {
  const directory = new URL('api/', CLIENT)
  const calls = []

  for (const entry of readdirSync(directory)) {
    if (entry.endsWith('.js') === false) continue
    const source = read(directory, entry)

    for (const match of source.matchAll(/\brequest(Multipart)?\(/g)) {
      const openParen = match.index + match[0].length - 1
      const call = callText(source, openParen)
      const argumentMatch = call.match(/^\(\s*([`'"])/)
      if (argumentMatch === null) continue

      const literal = readLiteral(call, argumentMatch.index + argumentMatch[0].length - 1)
      if (literal === null) continue

      const methodMatch = call.match(/method:\s*'([A-Z]+)'/)

      calls.push({
        file: entry,
        path: normalisePath(literal.raw),
        method: match[1] === 'Multipart' ? 'POST' : (methodMatch?.[1] ?? 'GET'),
      })
    }
  }

  return calls
}

// ------------------------------------------------------------------ matching

/** A path with `:p` (client) or `:param` (server) turns into a regular expression. */
function toPattern(path) {
  const escaped = path
    .split(/:p|:[A-Za-z]+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]+')

  return new RegExp(`^${escaped}/?$`)
}

/** True when a server route of the same method could serve this client call. */
function serves(call, route) {
  if (call.method !== route.method) return false
  return toPattern(`/api/v1${call.path}`).test(route.path)
}

// --------------------------------------------------------------------- tests

test('the client API modules and the server route table are both discoverable', () => {
  const surface = serverSurface()
  const calls = clientCalls()

  assert.ok(surface.length >= 140, `expected the whole server surface, found ${surface.length} routes`)
  assert.ok(calls.length >= 20, `expected the client's calls, found ${calls.length}`)
})

test('every endpoint the client calls exists on the server', () => {
  const surface = serverSurface()
  const missing = []

  for (const call of clientCalls()) {
    if (surface.some((route) => serves(call, route)) !== true) {
      missing.push(`${call.method} /api/v1${call.path} (${call.file})`)
    }
  }

  assert.deepEqual(missing, [], `the client calls endpoints the server does not declare:\n${missing.join('\n')}`)
})

test('the session and shell endpoints are all present', () => {
  const surface = serverSurface()

  for (const required of [
    { method: 'GET', path: '/api/v1/auth/me' },
    { method: 'POST', path: '/api/v1/auth/login' },
    { method: 'POST', path: '/api/v1/auth/logout' },
    { method: 'POST', path: '/api/v1/auth/logout-all' },
    { method: 'POST', path: '/api/v1/auth/change-password' },
    { method: 'GET', path: '/api/v1/ess/context' },
    { method: 'GET', path: '/api/v1/ess/notifications/unread-count' },
  ]) {
    assert.ok(
      surface.some((route) => route.method === required.method && route.path === required.path),
      `${required.method} ${required.path} is not mounted`,
    )
  }
})

test('the path parser reads a template with an expression and a query tail correctly', () => {
  // A guard on the test's own parser: these are the real shapes the client uses.
  assert.equal(normalisePath('/ess/notifications${queryOf(filters)}'), '/ess/notifications')
  assert.equal(normalisePath('/attendance/me${rangeQuery({ from, to })}'), '/attendance/me')
  assert.equal(
    normalisePath('/ess/notifications/${encodeURIComponent(id)}/read'),
    '/ess/notifications/:p/read',
  )
  assert.equal(normalisePath('/ess/leave/cancellations'), '/ess/leave/cancellations')
})

test('the client calls no absolute URL and no relative path', () => {
  for (const call of clientCalls()) {
    assert.equal(call.path.startsWith('/'), true, `${call.file} calls a relative path: ${call.path}`)
    assert.equal(call.path.includes('http'), false, `${call.file} calls an absolute URL`)
  }
})
