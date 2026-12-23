import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { HTTP_LIMITS, applyHttpLimits } from '../src/server.js'

/**
 * Phase 5: the socket-level limits, and the one attack they exist for.
 *
 * Node's own defaults allow a request to sit for five minutes and a header block to be dribbled in
 * for the same five minutes. A test that only read the numbers back would prove nothing about the
 * behaviour, so the last case here sends an oversized header block to a real socket and asserts the
 * server refuses it before the application sees it.
 */

test('the limits are applied to the server object', () => {
  const server = http.createServer()
  applyHttpLimits(server)

  assert.equal(server.headersTimeout, HTTP_LIMITS.headersTimeoutMs)
  assert.equal(server.requestTimeout, HTTP_LIMITS.requestTimeoutMs)
  assert.equal(server.keepAliveTimeout, HTTP_LIMITS.keepAliveTimeoutMs)
})

test('the values are the ones a proxy in front of us assumes', () => {
  assert.ok(HTTP_LIMITS.requestTimeoutMs <= 60_000, 'a request cannot hold a worker for a minute')
  assert.ok(HTTP_LIMITS.headersTimeoutMs <= HTTP_LIMITS.requestTimeoutMs)
  assert.ok(HTTP_LIMITS.keepAliveTimeoutMs < 60_000, 'the server closes idle sockets before the proxy does')
})

test('an oversized header block is refused by the socket layer, not the application', async () => {
  const app = createApp()
  const server = applyHttpLimits(http.createServer(app))
  server.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))

  const { port } = server.address()
  const status = await new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write('GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\n')
      socket.write(`X-Padding: ${'a'.repeat(20_000)}\r\n\r\n`)
    })

    let raw = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      raw += chunk
      if (raw.includes('\r\n')) {
        socket.destroy()
        resolve(raw.split('\r\n')[0])
      }
    })
    socket.on('error', reject)
    socket.setTimeout(5_000, () => {
      socket.destroy()
      resolve('timeout')
    })
  })

  await new Promise((resolve) => server.close(resolve))

  assert.match(status, / 431 /, `expected 431 Request Header Fields Too Large, got: ${status}`)
})
