import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

dotenv.config({ path: path.join(serverRoot, '.env'), quiet: true })

const DEFAULTS = Object.freeze({
  port: 5000,
  nodeEnv: 'development',
  clientUrl: 'http://localhost:5173',
})

const VALID_ENVIRONMENTS = new Set(['development', 'test', 'production'])

/** Documented shape of the connection string. Never a real credential. */
export const DATABASE_URL_EXAMPLE =
  'postgresql://USER:PASSWORD@localhost:5432/systems_workforce?schema=public'

const VALID_DATABASE_PROTOCOLS = new Set(['postgresql:', 'postgres:'])

/**
 * Raised when a database operation is attempted without usable configuration.
 * The message never contains the value of `DATABASE_URL`.
 */
export class DatabaseConfigurationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'DatabaseConfigurationError'
  }
}

function readNodeEnv(source) {
  const value = (source.NODE_ENV ?? '').trim()
  if (value === '') return DEFAULTS.nodeEnv
  if (!VALID_ENVIRONMENTS.has(value)) {
    throw new Error(
      `Invalid NODE_ENV "${value}". Expected one of: ${[...VALID_ENVIRONMENTS].join(', ')}.`,
    )
  }
  return value
}

function readPort(source) {
  const value = (source.PORT ?? '').trim()
  if (value === '') return DEFAULTS.port
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${value}". Expected an integer between 1 and 65535.`)
  }
  return port
}

function readClientUrl(source) {
  const raw = (source.CLIENT_URL ?? '').trim()
  const value = raw === '' ? DEFAULTS.clientUrl : raw
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(
      `Invalid CLIENT_URL "${value}". Expected an absolute URL such as ${DEFAULTS.clientUrl}.`,
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid CLIENT_URL "${value}". Expected an http or https URL.`)
  }
  return parsed.origin
}

/**
 * How far back an employee may correct their own attendance (BD-21: 30 calendar days).
 *
 * Configurable because the window is a policy, not a schema fact; the default is the approved
 * value, and an out-of-range setting fails fast rather than silently widening or closing the
 * window.
 */
/**
 * LD-29: the weekly-off pattern used when an employee has no schedule assignment covering a leave
 * date. An empty value means "refuse the calculation" — the system never silently assumes every
 * date is a working day. An establishment may configure its default week here instead, for example
 * `6,7` for a Monday-to-Friday office.
 */
function readFallbackWeeklyOffDays(source) {
  const raw = (source.LEAVE_FALLBACK_WEEKLY_OFF_DAYS ?? '').trim()
  if (raw === '') return Object.freeze([])

  const days = raw.split(',').map((part) => Number(part.trim()))
  if (days.length === 0 || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) {
    throw new Error('LEAVE_FALLBACK_WEEKLY_OFF_DAYS must be a comma-separated list of weekdays 1-7')
  }

  return Object.freeze([...new Set(days)].sort((left, right) => left - right))
}

/**
 * LD-16: how many calendar days in the past a leave request may start. `0` forbids retrospective
 * requests entirely.
 */
function readRetrospectiveWindowDays(source) {
  const raw = (source.LEAVE_RETROSPECTIVE_WINDOW_DAYS ?? '').trim()
  if (raw === '') return 7

  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > 90) {
    throw new Error('LEAVE_RETROSPECTIVE_WINDOW_DAYS must be an integer between 0 and 90')
  }

  return value
}

function readCorrectionWindowDays(source) {
  const raw = (source.ATTENDANCE_CORRECTION_WINDOW_DAYS ?? '').trim()
  if (raw === '') return 30

  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > 365) {
    throw new Error(
      `Invalid ATTENDANCE_CORRECTION_WINDOW_DAYS "${raw}". Expected an integer between 0 and 365.`,
    )
  }

  return value
}

/**
 * Where an uploaded employee document is stored, and how large it may be (ESS-07).
 *
 * The default is a directory inside the server tree rather than the system temporary directory: an
 * upload directory that a reboot empties would lose files that the database still references. The
 * path is resolved to an absolute one here so no request can influence it later.
 */
function readUploadDir(source) {
  const raw = (source.UPLOAD_DIR ?? '').trim()
  const value = raw === '' ? path.join(serverRoot, 'var', 'uploads') : raw
  return path.resolve(serverRoot, value)
}

/** 10 MiB by default: large enough for a passport scan, small enough to refuse a video. */
function readUploadMaxBytes(source) {
  const raw = (source.UPLOAD_MAX_BYTES ?? '').trim()
  if (raw === '') return 10 * 1024 * 1024

  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1024 || value > 100 * 1024 * 1024) {
    throw new Error('UPLOAD_MAX_BYTES must be an integer between 1024 and 104857600')
  }

  return value
}

/**
 * How many proxies to trust for `req.ip` and the protocol.
 *
 * Empty or `false` means "no proxy": Express then uses the socket address and ignores
 * `X-Forwarded-*`, which is correct when the API is reached directly and is the safe default
 * because a trusted header that nobody overwrites is a spoofed header. A hop count (`1` for one
 * load balancer) or `true` must be set deliberately, by whoever knows the topology.
 */
function readTrustProxy(source) {
  const raw = (source.TRUST_PROXY ?? '').trim()
  if (raw === '' || raw === 'false') return false

  if (raw === 'true') return 1

  const hops = Number(raw)
  if (!Number.isInteger(hops) || hops < 1 || hops > 10) {
    throw new Error('TRUST_PROXY must be empty, "false", "true" or a hop count between 1 and 10')
  }

  return hops
}

/**
 * The IANA zone a business date is resolved in.
 *
 * Validated here rather than at first use: an unknown zone name would otherwise throw from inside a
 * formatter, far from the variable that caused it. `Intl` is the only authority on zone names, so it
 * is asked directly.
 */
function readBusinessTimezone(source) {
  const value = (source.BUSINESS_TIMEZONE ?? '').trim()
  if (value === '') return 'UTC'

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
  } catch {
    throw new Error(
      `Invalid BUSINESS_TIMEZONE "${value}". Expected an IANA zone name such as Europe/London.`,
    )
  }

  return value
}

function readIntegerInRange(source, name, { fallback, min, max }) {
  const raw = (source[name] ?? '').trim()
  if (raw === '') return fallback

  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`)
  }

  return value
}

function readDatabaseUrl(source) {
  const value = (source.DATABASE_URL ?? '').trim()
  if (value === '') return null

  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(
      `Invalid DATABASE_URL. Expected a PostgreSQL connection URL such as ${DATABASE_URL_EXAMPLE}.`,
    )
  }
  if (!VALID_DATABASE_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      'Invalid DATABASE_URL. Expected a connection URL that starts with postgresql:// or postgres://.',
    )
  }
  return value
}

/**
 * Build a validated configuration object from an environment-like source.
 * Exported so tests can exercise validation without touching `process.env`.
 *
 * `DATABASE_URL` is optional: its absence disables database access rather than
 * preventing the process from starting. A present but malformed value fails fast,
 * and the error never echoes the value.
 */
export function readConfig(source = process.env) {
  const nodeEnv = readNodeEnv(source)
  const databaseUrl = readDatabaseUrl(source)
  const clientUrl = readClientUrl(source)
  const trustProxy = readTrustProxy(source)

  assertProductionConfiguration({ nodeEnv, databaseUrl, clientUrl })

  return Object.freeze({
    nodeEnv,
    isDevelopment: nodeEnv === 'development',
    isTest: nodeEnv === 'test',
    isProduction: nodeEnv === 'production',
    port: readPort(source),
    clientUrl,
    apiPrefix: '/api/v1',
    trustProxy,
    businessTimezone: readBusinessTimezone(source),
    attendance: Object.freeze({
      correctionWindowDays: readCorrectionWindowDays(source),
    }),
    leave: Object.freeze({
      fallbackWeeklyOffDays: readFallbackWeeklyOffDays(source),
      retrospectiveWindowDays: readRetrospectiveWindowDays(source),
    }),
    database: Object.freeze({
      url: databaseUrl,
      isConfigured: databaseUrl !== null,
    }),
    uploads: Object.freeze({
      dir: readUploadDir(source),
      maxBytes: readUploadMaxBytes(source),
    }),
    rateLimit: Object.freeze({
      loginMax: readIntegerInRange(source, 'RATE_LIMIT_LOGIN_MAX', { fallback: 10, min: 1, max: 1000 }),
      loginWindowMs: readIntegerInRange(source, 'RATE_LIMIT_LOGIN_WINDOW_MS', {
        fallback: 15 * 60 * 1000,
        min: 1000,
        max: 24 * 60 * 60 * 1000,
      }),
    }),
  })
}

/**
 * Refuse a production configuration that would run insecurely or uselessly.
 *
 * Development defaults are deliberately permissive: no database is fine, and `http://localhost` is
 * fine. Carried into production they are silent traps — an API without a database answers `503` to
 * every business request, and an `http` client URL means the session cookie is issued without
 * `Secure`, so the session identifier can travel in clear text. Both are refused here, at startup,
 * with a message that names the variable.
 *
 * A loopback `CLIENT_URL` stays allowed in production: a production-mode smoke test on one host is
 * a real workflow, and no browser sends a cookie over the network to `localhost`.
 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function assertProductionConfiguration({ nodeEnv, databaseUrl, clientUrl }) {
  if (nodeEnv !== 'production') return

  if (databaseUrl === null) {
    throw new Error('DATABASE_URL is required when NODE_ENV=production')
  }

  const host = new URL(clientUrl).hostname
  if (new URL(clientUrl).protocol !== 'https:' && !LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      'CLIENT_URL must be an https URL when NODE_ENV=production, so the session cookie is issued with Secure',
    )
  }
}

/**
 * Return the configured connection string or raise a clear, value-free error.
 * Called at the moment database access is requested, never at import time.
 */
export function requireDatabaseUrl(config = env) {
  if (!config.database.isConfigured) {
    throw new DatabaseConfigurationError(
      'DATABASE_URL is not configured. Copy server/.env.example to server/.env and set DATABASE_URL to a PostgreSQL connection URL.',
    )
  }
  return config.database.url
}

export const env = readConfig()
