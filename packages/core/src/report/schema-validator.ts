// A JSON Schema validator for the keywords of REPORT_SCHEMA and
// REPORT_SCHEMA_V1 only, so that Core can check a report read from a file
// without a runtime dependency. The tests compare it with Ajv on every golden
// report and on broken ones, and fail when a schema uses a keyword it lacks.

/** The keywords this validator implements; `$schema` and `title` are annotations. */
export const SUPPORTED_KEYWORDS: readonly string[] = [
  '$schema',
  'title',
  'type',
  'properties',
  'required',
  'additionalProperties',
  'const',
  'enum',
  'items',
  'oneOf',
  'allOf',
  'if',
  'then',
  'not',
  'minimum',
  'maximum',
  'pattern',
  'minLength',
]

type Schema = Readonly<Record<string, unknown>>

const own = (value: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key)

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasType(value: unknown, type: unknown): boolean {
  switch (type) {
    case 'object':
      return isObject(value)
    case 'array':
      return Array.isArray(value)
    case 'string':
      return typeof value === 'string'
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    default:
      return false
  }
}

/** Deep equality of JSON values, for `const` and `enum`. */
function equal(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => equal(item, b[index]))
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => own(b, key) && equal(a[key], b[key]))
    )
  }
  return false
}

const patterns = new Map<string, RegExp>()

function matches(pattern: string, value: string): boolean {
  let regexp = patterns.get(pattern)
  if (regexp === undefined) {
    // Ajv compiles patterns with the `u` flag.
    regexp = new RegExp(pattern, 'u')
    patterns.set(pattern, regexp)
  }
  return regexp.test(value)
}

/** JSON Pointer of a path, with `~` and `/` escaped. */
function pointer(path: readonly (string | number)[]): string {
  return path
    .map((segment) => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`)
    .join('')
}

/**
 * Validates `value` against `schema`. Returns the JSON Pointers of the values
 * that do not match, in document order, at most `limit` of them. Only the
 * schema decides how deep the validator goes: a value nested deeper than the
 * schema allows is rejected by `additionalProperties` or `type` first.
 */
export function validateSchema(schema: Schema, value: unknown, limit = 5): string[] {
  const errors: string[] = []

  function fails(node: Schema, data: unknown): boolean {
    return !check(node, data, [], true)
  }

  function check(
    node: Schema,
    data: unknown,
    path: readonly (string | number)[],
    quiet: boolean,
  ): boolean {
    const report = (at: readonly (string | number)[]): false => {
      if (!quiet && errors.length < limit) {
        errors.push(pointer(at))
      }
      return false
    }

    if (own(node, 'type') && !hasType(data, node.type)) {
      return report(path)
    }
    if (own(node, 'const') && !equal(data, node.const)) {
      return report(path)
    }
    if (own(node, 'enum') && !(node.enum as readonly unknown[]).some((item) => equal(item, data))) {
      return report(path)
    }
    if (typeof data === 'number') {
      if (own(node, 'minimum') && data < (node.minimum as number)) return report(path)
      if (own(node, 'maximum') && data > (node.maximum as number)) return report(path)
    }
    if (typeof data === 'string') {
      if (own(node, 'minLength') && Array.from(data).length < (node.minLength as number)) {
        return report(path)
      }
      if (own(node, 'pattern') && !matches(node.pattern as string, data)) return report(path)
    }

    let valid = true
    if (isObject(data)) {
      const properties = (own(node, 'properties') ? node.properties : {}) as Readonly<
        Record<string, Schema>
      >
      for (const key of (own(node, 'required') ? node.required : []) as readonly string[]) {
        if (!own(data, key)) {
          valid = report([...path, key])
        }
      }
      for (const key of Object.keys(data)) {
        if (own(properties, key)) {
          if (!check(properties[key] as Schema, data[key], [...path, key], quiet)) valid = false
        } else if (node.additionalProperties === false) {
          valid = report([...path, key])
        }
      }
    }
    if (Array.isArray(data) && own(node, 'items')) {
      data.forEach((item: unknown, index) => {
        if (!check(node.items as Schema, item, [...path, index], quiet)) valid = false
      })
    }
    if (own(node, 'allOf')) {
      for (const part of node.allOf as readonly Schema[]) {
        if (!check(part, data, path, quiet)) valid = false
      }
    }
    if (own(node, 'oneOf')) {
      const passing = (node.oneOf as readonly Schema[]).filter((part) => !fails(part, data)).length
      if (passing !== 1) valid = report(path)
    }
    if (own(node, 'if') && own(node, 'then') && !fails(node.if as Schema, data)) {
      if (!check(node.then as Schema, data, path, quiet)) valid = false
    }
    if (own(node, 'not') && !fails(node.not as Schema, data)) {
      valid = report(path)
    }
    return valid
  }

  check(schema, value, [], false)
  return errors
}
