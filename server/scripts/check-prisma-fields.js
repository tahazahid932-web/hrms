#!/usr/bin/env node
/**
 * Static check that every field named in a Prisma `select`/`include`/`orderBy` block exists in
 * `prisma/schema.prisma`.
 *
 * This exists because of M-11: four leave services selected `employeeCode` from `hr_employee`, a
 * column that has never existed. Unit tests passed anyway, because their fakes accept any field name;
 * the first integration test to touch the real schema failed. A `select` naming an unknown field is a
 * guaranteed runtime error on every call, so it can be caught without a database at all.
 *
 * The model is taken from the nearest preceding `db.<accessor>.<operation>` in the same statement
 * when that accessor maps to exactly one schema model. When it cannot be resolved the key is only
 * required to exist on some model, which still catches a name that exists nowhere.
 */

import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SCHEMA = path.join(ROOT, 'prisma', 'schema.prisma')
const SOURCE_DIRS = ['src']
const BLOCKS = ['select', 'include', 'orderBy']

// `data` and `where` are checked with the same model lookup, but their keys may also be Prisma
// operators (`in`, `contains`, `increment`) or nested writes (`connect`, `create`), which are not
// columns. The allowlist keeps those out of the report rather than teaching the parser about them.
const OPERATORS = new Set([
  'AND', 'OR', 'NOT', 'equals', 'not', 'in', 'notIn', 'lt', 'lte', 'gt', 'gte', 'contains', 'startsWith',
  'endsWith', 'mode', 'search', 'some', 'every', 'none', 'is', 'isNot', 'has', 'hasSome', 'hasEvery',
  'isEmpty', 'set', 'push', 'unset', 'increment', 'decrement', 'multiply', 'divide', 'connect',
  'disconnect', 'connectOrCreate', 'create', 'createMany', 'update', 'updateMany', 'upsert', 'delete',
  'deleteMany', 'setNull', 'path', 'position',
])

function parseSchema(text) {
  const models = new Map()
  const enums = new Set()
  let current = null

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('//')) continue

    const model = /^model\s+(\w+)\s*\{/.exec(line)
    if (model !== null) {
      current = { name: model[1], fields: new Set() }
      models.set(current.name, current)
      continue
    }

    const enumMatch = /^enum\s+(\w+)\s*\{/.exec(line)
    if (enumMatch !== null) {
      enums.add(enumMatch[1])
      current = null
      continue
    }

    if (line === '}') {
      current = null
      continue
    }

    if (current !== null) {
      const field = /^(\w+)\s+\w+/.exec(line)
      if (field !== null) current.fields.add(field[1])
    }
  }

  return { models, enums }
}

const accessorToModel = (models) => {
  const map = new Map()

  for (const name of models.keys()) {
    const accessor = name.charAt(0).toLowerCase() + name.slice(1)
    map.set(accessor, map.has(accessor) ? null : name)
  }

  return map
}

async function sourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []

  for (const entry of entries) {
    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) files.push(...(await sourceFiles(full)))
    else if (entry.name.endsWith('.js')) files.push(full)
  }

  return files
}

/** Top-level keys of the object literal that starts at `open` (index of its `{`). */
function topLevelKeys(text, open) {
  const keys = []
  let depth = 0
  let expectKey = false

  for (let index = open; index < text.length; index += 1) {
    const character = text[index]

    if (character === '{') {
      depth += 1
      if (depth === 1) expectKey = true
      continue
    }

    if (character === '}') {
      depth -= 1
      if (depth === 0) return keys
      continue
    }

    if (depth !== 1) continue

    if (character === ',') {
      expectKey = true
      continue
    }

    if (expectKey === true && /[\w$]/.test(character) === true) {
      // `...spread(arg)` and `...spread` are not keys: the token starts at the dot, which this loop
      // reaches first, so a name preceded by a dot is skipped along with the entry.
      if (text[index - 1] === '.') {
        expectKey = false
        continue
      }

      const match = /^([\w$]+)\s*(:|\()/.exec(text.slice(index))
      if (match !== null) keys.push({ key: match[1], at: index })
      expectKey = false
    }
  }

  return keys
}

/** Index of the `}` that closes the object opened at `open`. */
function closingBrace(text, open) {
  let depth = 0

  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }

  return text.length
}

const MODEL_CALL = /\.(?:(\w+)\.)?(findFirst|findMany|findUnique|findUniqueOrThrow|findFirstOrThrow|create|createMany|update|updateMany|upsert|delete|count|aggregate|groupBy)\s*\(\s*\{/g

/** Index of the `)` that closes the call whose `(` is at `open`. */
function closingParen(text, open) {
  let depth = 0

  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '(') depth += 1
    else if (text[index] === ')') {
      depth -= 1
      if (depth === 0) return index
    }
  }

  return text.length
}

/**
 * The model of the innermost `db.<accessor>.<operation>(...)` call enclosing `position`.
 *
 * The innermost enclosing call is right even when a statement holds several queries, or a
 * `groupBy`/`$transaction` sits between: the nearest *preceding* call would attribute the fields of
 * one model to the row type of another.
 */
function modelAt(text, position, accessorMap) {
  const calls = []
  MODEL_CALL.lastIndex = 0
  let match

  while ((match = MODEL_CALL.exec(text)) !== null) {
    const open = match.index + match[0].length - 1
    calls.push({ model: match[1] === undefined ? null : accessorMap.get(match[1]) ?? null, open, close: closingParen(text, open) })
  }

  const enclosing = calls
    .filter((call) => call.model !== null && call.open < position && position < call.close)
    .sort((left, right) => right.open - left.open)

  return enclosing.length === 0 ? null : enclosing[0].model
}

async function main() {
  const { models } = parseSchema(await readFile(SCHEMA, 'utf8'))
  const accessorMap = accessorToModel(models)
  const everyField = new Set([...models.values()].flatMap((model) => [...model.fields]))

  const problems = []
  let checked = 0

  for (const dir of SOURCE_DIRS) {
    for (const file of await sourceFiles(path.join(ROOT, dir))) {
      const text = await readFile(file, 'utf8')

      // Shared select constants (`const EMPLOYEE_SELECT = { ... }`) are where M-11 actually lived: the
      // literal is passed to many calls, so no single call site identifies its model. Its keys are
      // checked against the union of every model's fields, which still catches a name that exists
      // nowhere — the defect class this check is for.
      const constants = /const\s+([A-Z0-9_]*SELECT[A-Z0-9_]*)\s*=\s*(?:Object\.freeze\()?\s*\{/g
      let constant

      while ((constant = constants.exec(text)) !== null) {
        const open = text.indexOf('{', constant.index)
        const keys = topLevelKeys(text, open)

        for (const { key } of keys) {
          checked += 1
          if (everyField.has(key) === false && key !== '_count') {
            problems.push({ file, block: constant[1], key, model: null })
          }
        }
      }

      const candidates = []

      for (const block of [...BLOCKS, 'data', 'where']) {
        const pattern = new RegExp(`\\b${block}\\s*:\\s*\\{`, 'g')
        let match

        while ((match = pattern.exec(text)) !== null) {
          const open = text.indexOf('{', match.index)
          candidates.push({ block, index: match.index, open, keys: topLevelKeys(text, open) })
        }
      }

      // A `select` nested inside another select or include belongs to a relation, not to the model of
      // the enclosing call, so its keys are checked against the relation's model — which this static
      // pass does not resolve. Dropping the nested blocks avoids reporting the outer model's fields.
      candidates.sort((left, right) => left.index - right.index)
      const spans = []

      for (const candidate of candidates) {
        if (spans.some(([start, end]) => candidate.index > start && candidate.index < end)) continue
        spans.push([candidate.open, closingBrace(text, candidate.open)])

        {
          const open = candidate.open
          const block = candidate.block
          const modelName = modelAt(text, candidate.index, accessorMap)
          const model = modelName === null ? null : models.get(modelName)

          // `data` and `where` also appear in response envelopes and in error details, so an
          // unresolved model there proves nothing and is skipped rather than guessed at.
          if (block !== 'select' && block !== 'include' && block !== 'orderBy' && model === null) continue

          for (const { key } of candidate.keys) {
            checked += 1
            if (OPERATORS.has(key)) continue

            if (model !== null) {
              if (model.fields.has(key) === false && key !== '_count' && key !== '_avg' && key !== '_sum' && key !== '_min' && key !== '_max') {
                problems.push({ file, block, key, model: model.name })
              }
            } else if (everyField.has(key) === false) {
              problems.push({ file, block, key, model: null })
            }
          }
        }
      }
    }
  }

  for (const problem of problems) {
    const where = problem.model === null ? 'every schema model' : `model ${problem.model}`
    console.error(
      `${path.relative(ROOT, problem.file)}: ${problem.block} names "${problem.key}", absent from ${where}`,
    )
  }

  if (problems.length > 0) {
    console.error(`\nPrisma field check failed: ${problems.length} unknown field(s) of ${checked} checked.`)
    process.exitCode = 1
    return
  }

  console.log(`Prisma field check passed: ${checked} field references across ${models.size} models.`)
}

await main()
