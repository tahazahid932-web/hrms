/**
 * A stubbed `fetch` for the API tests.
 *
 * The transport is the boundary these tests are allowed to fake: everything above it — path
 * building, query strings, envelope reading, error translation — is the real code. A handler
 * receives the URL and options and returns a response-like object, so a test can assert on the
 * request and on what the module made of the answer.
 */

export function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  }
}

export function emptyResponse(status = 204) {
  return { ok: status >= 200 && status < 300, status, text: async () => '' }
}

/**
 * Install a stub, run the body, restore the real `fetch` — even when the body throws.
 *
 * @param {(url: string, options: object, callNumber: number) => object} handler
 * @param {(calls: Array<{ url: string, options: object }>) => Promise<unknown>} run
 */
export async function withStubbedFetch(handler, run) {
  const calls = []
  const original = globalThis.fetch

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options })
    return handler(url, options, calls.length)
  }

  try {
    return await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

/** The path and query of a call, without the base URL. */
export function pathOf(call) {
  return call.url.replace(/^\/api\/v1/, '')
}

/** The body a call sent, parsed back from its JSON string. */
export function bodyOf(call) {
  return call.options.body === undefined ? undefined : JSON.parse(call.options.body)
}
