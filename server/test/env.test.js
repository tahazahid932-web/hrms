import assert from 'node:assert/strict'
import test from 'node:test'
import { DATABASE_URL_EXAMPLE, readConfig, requireDatabaseUrl } from '../src/config/env.js'

test('applies defaults when nothing is configured', () => {
  const config = readConfig({})

  assert.equal(config.nodeEnv, 'development')
  assert.equal(config.port, 5000)
  assert.equal(config.clientUrl, 'http://localhost:5173')
  assert.equal(config.apiPrefix, '/api/v1')
  assert.equal(config.database.url, null)
  assert.equal(config.database.isConfigured, false)
})

test('accepts a complete valid configuration', () => {
  const config = readConfig({
    NODE_ENV: 'production',
    PORT: '8080',
    CLIENT_URL: 'https://app.example.com/path',
    DATABASE_URL: DATABASE_URL_EXAMPLE,
  })

  assert.equal(config.nodeEnv, 'production')
  assert.equal(config.isProduction, true)
  assert.equal(config.port, 8080)
  assert.equal(config.clientUrl, 'https://app.example.com')
  assert.equal(config.database.isConfigured, true)
})

test('rejects an unknown NODE_ENV', () => {
  assert.throws(() => readConfig({ NODE_ENV: 'staging' }), /Invalid NODE_ENV/)
})

test('rejects invalid PORT values', () => {
  for (const port of ['0', '70000', '-1', 'abc', '80.5']) {
    assert.throws(() => readConfig({ PORT: port }), /Invalid PORT/, port)
  }
})

test('rejects an invalid CLIENT_URL', () => {
  assert.throws(() => readConfig({ CLIENT_URL: 'not-a-url' }), /Invalid CLIENT_URL/)
  assert.throws(() => readConfig({ CLIENT_URL: 'ftp://example.com' }), /Invalid CLIENT_URL/)
})

test('rejects a DATABASE_URL that is not PostgreSQL', () => {
  assert.throws(
    () => readConfig({ DATABASE_URL: 'mysql://user:pass@localhost:3306/db' }),
    /postgresql:\/\//,
  )
})

test('never echoes the DATABASE_URL value in a validation error', () => {
  const password = 'super-secret-password'

  try {
    readConfig({ DATABASE_URL: `postgresql://user:${password}@` })
    assert.fail('expected readConfig to throw')
  } catch (error) {
    assert.match(error.message, /Invalid DATABASE_URL/)
    assert.ok(!error.message.includes(password), 'error message leaked the password')
    assert.ok(!error.message.includes('user:'), 'error message leaked the user info')
  }
})

test('requireDatabaseUrl fails with a typed, value-free error when unset', () => {
  const config = readConfig({})

  assert.throws(
    () => requireDatabaseUrl(config),
    (error) => {
      assert.equal(error.name, 'DatabaseConfigurationError')
      assert.match(error.message, /DATABASE_URL is not configured/)
      assert.ok(!error.message.includes('postgresql://'), 'error message leaked a URL')
      return true
    },
  )
})

test('requireDatabaseUrl returns the configured value', () => {
  const config = readConfig({ DATABASE_URL: DATABASE_URL_EXAMPLE })
  assert.equal(requireDatabaseUrl(config), DATABASE_URL_EXAMPLE)
})

test('the configuration object is frozen', () => {
  const config = readConfig({})
  assert.equal(Object.isFrozen(config), true)
  assert.equal(Object.isFrozen(config.database), true)
})

test('production refuses to start without DATABASE_URL', () => {
  assert.throws(
    () => readConfig({ NODE_ENV: 'production', CLIENT_URL: 'https://app.example.com' }),
    /DATABASE_URL is required when NODE_ENV=production/,
  )
})

test('production refuses a non-https client origin, because the cookie would lose Secure', () => {
  assert.throws(
    () =>
      readConfig({
        NODE_ENV: 'production',
        CLIENT_URL: 'http://app.example.com',
        DATABASE_URL: DATABASE_URL_EXAMPLE,
      }),
    /CLIENT_URL must be an https URL/,
  )
})

test('a loopback client origin stays allowed in production for a single-host smoke test', () => {
  for (const clientUrl of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    const config = readConfig({
      NODE_ENV: 'production',
      CLIENT_URL: clientUrl,
      DATABASE_URL: DATABASE_URL_EXAMPLE,
    })
    assert.equal(config.isProduction, true)
  }
})

test('proxy trust is off by default and validated when set', () => {
  assert.equal(readConfig({}).trustProxy, false)
  assert.equal(readConfig({ TRUST_PROXY: 'false' }).trustProxy, false)
  assert.equal(readConfig({ TRUST_PROXY: '1' }).trustProxy, 1)
  assert.equal(readConfig({ TRUST_PROXY: 'true' }).trustProxy, 1)
  assert.throws(() => readConfig({ TRUST_PROXY: '0' }), /TRUST_PROXY/)
  assert.throws(() => readConfig({ TRUST_PROXY: 'load-balancer' }), /TRUST_PROXY/)
  assert.throws(() => readConfig({ TRUST_PROXY: '11' }), /TRUST_PROXY/)
})

test('the login rate limit has approved defaults and refuses a nonsensical setting', () => {
  const config = readConfig({})
  assert.equal(config.rateLimit.loginMax, 10)
  assert.equal(config.rateLimit.loginWindowMs, 900_000)

  assert.equal(readConfig({ RATE_LIMIT_LOGIN_MAX: '25' }).rateLimit.loginMax, 25)
  assert.throws(() => readConfig({ RATE_LIMIT_LOGIN_MAX: '0' }), /RATE_LIMIT_LOGIN_MAX/)
  assert.throws(() => readConfig({ RATE_LIMIT_LOGIN_MAX: 'many' }), /RATE_LIMIT_LOGIN_MAX/)
  assert.throws(() => readConfig({ RATE_LIMIT_LOGIN_WINDOW_MS: '10' }), /RATE_LIMIT_LOGIN_WINDOW_MS/)
})

test('the business timezone defaults to UTC, accepts an IANA zone, and refuses anything else', () => {
  assert.equal(readConfig({}).businessTimezone, 'UTC')
  assert.equal(readConfig({ BUSINESS_TIMEZONE: ' Europe/London ' }).businessTimezone, 'Europe/London')

  assert.throws(
    () => readConfig({ BUSINESS_TIMEZONE: 'Mars/Phobos' }),
    /Invalid BUSINESS_TIMEZONE "Mars\/Phobos"/,
  )
})
