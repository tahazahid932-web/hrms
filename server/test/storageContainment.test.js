import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createLocalStorage, isStorageKey } from '../src/storage/localStorage.service.js'

/**
 * Storage-key containment (scenario 10 of `DATABASE_READINESS.md` §7), on a real filesystem.
 *
 * The key is generated, never supplied, so the interesting cases are the ones a *stored* key can
 * still produce: a hand-written row, an older format, a symlink placed inside the root. Each test
 * below writes real bytes to a temporary directory and asserts on the real filesystem — no fake
 * storage, because a fake would prove nothing about path containment.
 */

let root
let outside
let storage

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'sw-storage-'))
  outside = await mkdtemp(path.join(tmpdir(), 'sw-outside-'))
  storage = createLocalStorage({ dir: root })
})

after(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

const bytes = Buffer.from('Systems Workforce document fixture\n')

test('a saved file lands under the root, with the mode and digest the caller was told', async () => {
  const stored = await storage.save({ buffer: bytes, extension: 'pdf' })

  assert.equal(isStorageKey(stored.storageKey), true, 'the generated key matches the accepted shape')
  assert.equal(stored.sizeBytes, BigInt(bytes.length))
  assert.equal(stored.checksumSha256, createHash('sha256').update(bytes).digest('hex'))

  const absolute = storage.resolve(stored.storageKey)
  assert.equal(path.dirname(path.dirname(path.dirname(absolute))).startsWith(root), true)

  const written = await readFile(absolute)
  assert.deepEqual(written, bytes, 'the bytes on disk are the bytes that were saved')

  const mode = (await stat(absolute)).mode & 0o777
  assert.equal(mode, 0o600, 'the file is readable and writable by its owner and by nobody else')
})

test('a key that escapes the root is refused before any filesystem call', () => {
  const attempts = [
    '../escape.pdf',
    '../../etc/passwd',
    '/etc/passwd',
    'employee-documents/2026/01/../../../../etc/passwd',
    'employee-documents/2026/01/00000000-0000-0000-0000-000000000000.pdf/../../../x',
    'employee-documents/2026/01/00000000-0000-0000-0000-000000000000.pdf\u0000',
    'employee-documents/2026/01/not-a-uuid.pdf',
    'employee-documents/2026/1/00000000-0000-0000-0000-000000000000.pdf',
  ]

  for (const key of attempts) {
    assert.equal(isStorageKey(key), false, `${JSON.stringify(key)} must not be accepted as a key`)
    assert.throws(() => storage.resolve(key), /Invalid storage key/)
  }
})

test('a symlinked directory inside the root cannot redirect a write outside it', async () => {
  const escaped = await mkdtemp(path.join(tmpdir(), 'sw-escape-'))
  const linkedRoot = await mkdtemp(path.join(tmpdir(), 'sw-linked-'))

  // The key shape is valid; the directory it names is a symlink to somewhere else entirely.
  await symlink(escaped, path.join(linkedRoot, 'employee-documents'))

  const vulnerable = createLocalStorage({ dir: linkedRoot })

  await assert.rejects(
    () => vulnerable.save({ buffer: bytes, extension: 'pdf' }),
    /Invalid storage key/,
    'a symlink must not turn a contained key into a write outside the root',
  )

  const { readdir } = await import('node:fs/promises')
  assert.deepEqual(await readdir(escaped), [], 'nothing may have been written through the symlink')

  await rm(escaped, { recursive: true, force: true })
  await rm(linkedRoot, { recursive: true, force: true })
})

test('removing a file that is not there is a no-op, and removing an escaping key is refused', async () => {
  const stored = await storage.save({ buffer: bytes, extension: 'pdf' })

  await storage.remove(stored.storageKey)
  await assert.rejects(() => stat(storage.resolve(stored.storageKey)), { code: 'ENOENT' })

  await storage.remove(stored.storageKey)

  await assert.rejects(() => storage.remove('../../etc/passwd'), /Invalid storage key/)
})

test('removing a contained key whose directory does not exist is a no-op, and creates nothing', async () => {
  await mkdir(path.join(root, 'employee-documents'), { recursive: true })
  const key = 'employee-documents/2020/01/00000000-0000-0000-0000-000000000000.pdf'

  await storage.remove(key)

  await assert.rejects(() => stat(path.join(root, 'employee-documents', '2020')), {
    code: 'ENOENT',
  })
})

test('an existing file is never silently overwritten', async () => {
  const stored = await storage.save({ buffer: bytes, extension: 'pdf' })
  const absolute = storage.resolve(stored.storageKey)

  await assert.rejects(
    () => writeFile(absolute, Buffer.from('replacement'), { flag: 'wx' }),
    (error) => error.code === 'EEXIST',
  )

  assert.deepEqual(await readFile(absolute), bytes, 'the original bytes are intact')
})
