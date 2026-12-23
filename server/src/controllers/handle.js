/**
 * Wrap an async route handler so a rejected promise reaches the error middleware.
 * Keeps controllers free of repeated try/catch blocks.
 */
export function handle(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res)).catch(next)
  }
}
