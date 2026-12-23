import { ConflictError } from '../utils/AppError.js'

/**
 * Adjacency-list traversal for the location, department and position hierarchies.
 *
 * The walks are iterative, cycle-safe and bounded. The bound is a defensive guard against
 * a corrupted or hostile tree, not a business depth rule: only departments have an
 * approved depth limit, and it is applied by the department service.
 */

const DEFAULT_MAX_NODES = 1_000

/**
 * Ancestors of a node, nearest first. The node itself is not included.
 *
 * @param {string} startId
 * @param {(id: string) => Promise<string|null>} getParentId
 */
export async function walkAncestors(startId, getParentId, { maxNodes = DEFAULT_MAX_NODES } = {}) {
  const visited = new Set()
  const ancestors = []
  let currentId = startId

  while (currentId !== null && currentId !== undefined) {
    if (visited.has(currentId)) {
      throw new ConflictError('Hierarchy contains a cycle and cannot be traversed safely')
    }
    visited.add(currentId)

    if (ancestors.length >= maxNodes) {
      throw new ConflictError('Hierarchy is too deep to traverse safely')
    }

    const parentId = await getParentId(currentId)
    if (parentId === null || parentId === undefined) break

    ancestors.push(parentId)
    currentId = parentId
  }

  return ancestors
}

/**
 * Height of the subtree rooted at a node: the number of edges to its deepest descendant.
 * A leaf has height 0.
 *
 * @param {string} startId
 * @param {(id: string) => Promise<string[]>} getChildIds
 */
export async function subtreeHeight(startId, getChildIds, { maxNodes = DEFAULT_MAX_NODES } = {}) {
  const visited = new Set([startId])
  let frontier = [startId]
  let height = 0

  while (frontier.length > 0) {
    const next = []

    for (const id of frontier) {
      const children = await getChildIds(id)

      for (const childId of children) {
        if (visited.has(childId)) continue
        visited.add(childId)
        next.push(childId)

        if (visited.size > maxNodes) {
          throw new ConflictError('Hierarchy is too large to traverse safely')
        }
      }
    }

    if (next.length > 0) height += 1
    frontier = next
  }

  return height
}

/**
 * Reject a parent assignment that would make a node its own ancestor.
 *
 * @param {string} nodeId the node being moved
 * @param {string|null} parentId the proposed parent
 * @param {(id: string) => Promise<string|null>} getParentId
 * @param {string} label human name used in the error message
 */
export async function assertNoCycle(nodeId, parentId, getParentId, label = 'Record') {
  if (parentId === null || parentId === undefined) return

  if (parentId === nodeId) {
    throw new ConflictError(`${label} cannot be its own parent`)
  }

  const ancestors = await walkAncestors(parentId, getParentId)

  if (ancestors.includes(nodeId)) {
    throw new ConflictError(`${label} hierarchy would contain a cycle`)
  }
}

/** Depth of a node where the root has depth 1. */
export async function depthOf(nodeId, getParentId, options) {
  const ancestors = await walkAncestors(nodeId, getParentId, options)
  return ancestors.length + 1
}
