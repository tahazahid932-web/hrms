import http from 'node:http'
import app from './app.js'
import { env } from './config/env.js'
import { applyHttpLimits, registerShutdownHandlers } from './server.js'
import { checkDatabaseConnection } from './utils/prisma.js'

// `http.createServer` rather than `app.listen`: the socket timeouts below live on the server, and
// `app.listen` hides it.
const server = http.createServer(app)
applyHttpLimits(server)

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
