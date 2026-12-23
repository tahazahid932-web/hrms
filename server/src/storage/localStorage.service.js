import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { env } from '../config/env.js'

/**
 * The local storage provider for employee document uploads (ESS-07).
 *
 * `StorageProvider.LOCAL` is the only provider this project can honestly support: no S3 bucket, no
 * Azure container and no GCS bucket is configured, and a service that pretended to have them would
 * fail at the worst moment. The interface here is deliberately storage-agnostic (save, resolve,
 * remove) so a cloud adapter can be added later without changing the upload service.
 *
 * ### The storage key is generated, never supplied
 *
 * Keys are `employee-documents/<YYYY>/<MM>/<uuid>.<extension>`, where the uuid is random and the
 * extension comes from the detected file type. Nothing a client sends reaches a path: no filename,
 * no directory, no `..`. `resolve()` re-proves containment anyway, because a key stored by an older
 * version or written by hand must not be able to escape the configured directory.
 *
 * ### Files are written with `wx`
 *
 * A key collision is an error rather than a silent overwrite. The keys are random, so a collision is
 * a bug or an attack; in both cases refusing is right.
 */

const KEY_PATTERN = /^employee-documents\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/

/** A path segment could never be part of a key, and a key is the only thing accepted here. */
export function isStorageKey(value) {
  return typeof value === 'string' && KEY_PATTERN.test(value)
}

export function createLocalStorage({ dir = env.uploads.dir, now = () => new Date() } = {}) {
  const root = path.resolve(dir)

  /** Turn a verified key into an absolute path, refusing anything that escapes the root. */
  function resolve(storageKey) {
    if (!isStorageKey(storageKey)) throw new Error('Invalid storage key')

    const absolute = path.resolve(root, storageKey)
    if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
      throw new Error('Invalid storage key')
    }

    return absolute
  }

  /**
   * Re-prove containment on the filesystem, not only in the string.
   *
   * `resolve` compares path segments, so a symlink placed inside the root would still pass: the key
   * would look contained while the directory it names lives somewhere else. Every write and delete
   * therefore resolves the *parent directory* through `realpath` and checks the result is the root
   * or below it. The root itself is resolved once, at construction.
   */
  async function assertRealContainment(absolutePath) {
    const realRoot = await realpath(root)
    let current = path.dirname(absolutePath)

    // Walk up to the deepest directory that exists. Checking before `mkdir` matters: creating the
    // directories first would already have followed the symlink out of the root.
    for (;;) {
      try {
        const real = await realpath(current)
        if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) {
          throw new Error('Invalid storage key')
        }
        return
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        const parent = path.dirname(current)
        if (parent === current) throw new Error('Invalid storage key')
        current = parent
      }
    }
  }

  return {
    provider: 'LOCAL',
    root,

    resolve,

    /**
     * Create the storage root if it is absent.
     *
     * `assertRealContainment` resolves the root with `realpath`, so a root that does not exist makes
     * every upload fail with an opaque `ENOENT` and a `500`. The default root is `server/var/uploads`,
     * which is git-ignored and therefore absent on a fresh checkout, so the root is provisioned at
     * start-up instead of on the first upload: an unusable storage directory is a deployment fault
     * and should stop the process, not a request.
     */
    async ensureRoot() {
      await mkdir(root, { recursive: true })
      await realpath(root)
      return root
    },

    /**
     * Write one file and report what was stored.
     *
     * The checksum is computed from the bytes that are written, not from the bytes that were
     * received: a partial write is impossible to observe afterwards, so the digest and the size are
     * taken from the same buffer the write used.
     */
    async save({ buffer, extension, clock = now() }) {
      const year = String(clock.getUTCFullYear())
      const month = String(clock.getUTCMonth() + 1).padStart(2, '0')
      const storageKey = `employee-documents/${year}/${month}/${randomBytes(16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}.${extension}`

      const absolute = resolve(storageKey)
      await assertRealContainment(absolute)
      await mkdir(path.dirname(absolute), { recursive: true })
      await assertRealContainment(absolute)
      // Owner-only: an employee document is served through the API, so nothing else on the host —
      // no group member, no other account — has any reason to read the file directly.
      await writeFile(absolute, buffer, { flag: 'wx', mode: 0o600 })

      return {
        storageKey,
        sizeBytes: BigInt(buffer.length),
        checksumSha256: createHash('sha256').update(buffer).digest('hex'),
      }
    },

    /**
     * Read one stored file for a download.
     *
     * Containment is proved three times and each one covers a different attack: `resolve` refuses a
     * key that is not the generated shape, `assertRealContainment` refuses a parent directory that
     * resolves outside the root, and the `realpath` of the file itself refuses a *file* that is a
     * symlink pointing out — which the parent check cannot see, because the parent is legitimate.
     * A non-regular file (FIFO, device, directory) is refused rather than read: a download endpoint
     * that can be made to block on a FIFO is a denial of service.
     *
     * A missing file throws the underlying `ENOENT`; the caller decides what to say about it, and it
     * must not say where the file would have been.
     */
    async read(storageKey) {
      const absolute = resolve(storageKey)
      await assertRealContainment(absolute)

      const realRoot = await realpath(root)
      const realFile = await realpath(absolute)

      if (realFile !== realRoot && !realFile.startsWith(`${realRoot}${path.sep}`)) {
        throw new Error('Invalid storage key')
      }

      const stats = await stat(realFile)

      if (!stats.isFile()) throw new Error('Invalid storage key')

      return { buffer: await readFile(realFile), sizeBytes: BigInt(stats.size) }
    },

    /**
     * Remove a file that was written for a change that then failed.
     *
     * `force` keeps a missing file from turning the failure path into a second failure: the caller is
     * already handling one error, and the orphaned row is the database's business, not this call's.
     */
    async remove(storageKey) {
      const absolute = resolve(storageKey)
      await assertRealContainment(absolute).catch(() => {
        throw new Error('Invalid storage key')
      })
      await rm(absolute, { force: true })
    },
  }
}

export const localStorage = createLocalStorage()

export default localStorage
