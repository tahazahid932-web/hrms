import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import test from 'node:test'
import { createShutdownHandler, registerShutdownHandlers } from '../src/server.js'

const silentLogger = { log() {}, warn() {}, error() {} }

async function listeningServer() {
  const server = http.createServer((req, res) => res.end('ok'))
  await new Promise((resolve) => server.listen(0, resolve))
  return server
}

test('stops the server and disconnects the client', async () => {
  const server = await listeningServer()
  let disconnects = 0

  const shutdown = createShutdownHandler({
    server,
    disconnect: async () => {
      disconnects += 1
    },
    logger: silentLogger,
  })

  await shutdown('SIGTERM')

  assert.equal(server.listening, false)
  assert.equal(disconnects, 1)
})

test('runs once even when called concurrently', async () => {
  const server = await listeningServer()
  let disconnects = 0

  const shutdown = createShutdownHandler({
    server,
    disconnect: async () => {
      disconnects += 1
    },
    logger: silentLogger,
  })

  const first = shutdown('SIGINT')
  const second = shutdown('SIGTERM')

  assert.equal(first, second, 'a second call must reuse the pending shutdown')
  await first
  await shutdown('SIGTERM')

  assert.equal(disconnects, 1)
})

test('is safe when the server never started listening', async () => {
  const server = http.createServer()
  let disconnects = 0

  const shutdown = createShutdownHandler({
    server,
    disconnect: async () => {
      disconnects += 1
    },
    logger: silentLogger,
  })

  await shutdown('SIGTERM')

  assert.equal(disconnects, 1)
})

test('is safe when no database client was ever created', async () => {
  const server = await listeningServer()
  const shutdown = createShutdownHandler({ server, logger: silentLogger })

  await assert.doesNotReject(shutdown('SIGTERM'))
  assert.equal(server.listening, false)
})

test('resolves even when the disconnect step fails', async () => {
  const server = await listeningServer()
  const logged = []

  const shutdown = createShutdownHandler({
    server,
    disconnect: async () => {
      throw new Error('pool already closed')
    },
    logger: { log() {}, warn() {}, error: (message) => logged.push(message) },
  })

  await assert.doesNotReject(shutdown('SIGTERM'))
  assert.match(logged.join(' '), /pool already closed/)
})

test('registers SIGINT and SIGTERM exactly once each', async () => {
  const fakeProcess = new EventEmitter()
  let exits = 0
  fakeProcess.exit = () => {
    exits += 1
  }

  registerShutdownHandlers({
    server: { listening: false },
    disconnect: async () => {},
    logger: silentLogger,
    processRef: fakeProcess,
  })

  assert.equal(fakeProcess.listenerCount('SIGINT'), 1)
  assert.equal(fakeProcess.listenerCount('SIGTERM'), 1)

  fakeProcess.emit('SIGINT')
  fakeProcess.emit('SIGINT')
  await new Promise((resolve) => setTimeout(resolve, 25))

  assert.equal(exits, 1, 'duplicate signals must not trigger a second shutdown')
})
