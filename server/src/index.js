import http from 'node:http'
import app from './app.js'
import { env } from './config/env.js'
import { applyHttpLimits, registerShutdownHandlers } from './server.js'
import { localStorage } from './storage/localStorage.service.js'
import { checkDatabaseConnection } from './utils/prisma.js'

// `http.createServer` rather than `app.listen`: the socket timeouts below live on the server, and
// `app.listen` hides it.
const server = http.createServer(app)
applyHttpLimits(server)

// Employee documents are written to a directory that is git-ignored, so it is absent on a fresh
// checkout. Provisioning it here makes an unusable upload directory a start-up failure with a
// readable message instead of a `500` on the first upload.
localStorage
  .ensureRoot()
  .then((root) => console.log(`[uploads] storage ready at ${root}`))
  .catch((error) => {
    console.error(`[uploads] Cannot use the upload directory: ${error.message}`)
    process.exit(1)
  })

server.listen(env.port, () => {
  console.log(
    `Systems Workforce API listening on http://localhost:${env.port}${env.apiPrefix} (${env.nodeEnv})`,
  )

  checkDatabaseConnection()
    .then((result) => {
      if (result.status === 'connected') {
        console.log(`[db] ${result.message}`)
        return
      }
      if (result.status === 'not-configured') {
        console.warn(`[db] ${result.message}`)
        return
      }
      console.error(`[db] ${result.message}`)
    })
    .catch((error) => {
      console.error(`[db] Database check crashed: ${error.message}`)
    })
})

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Cannot start the API: port ${env.port} is already in use.`)
  } else {
    console.error(`Cannot start the API: ${error.message}`)
  }
  process.exit(1)
})

registerShutdownHandlers({ server })
