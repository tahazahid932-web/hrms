import { Router } from 'express'
import { createHealthController } from '../controllers/health.controller.js'

/**
 * `/health` is liveness: the process is up and serving HTTP.
 * `/health/ready` is readiness: the process can reach its database right now.
 */
export function createHealthRoutes({ service } = {}) {
  const controller = createHealthController({ service })
  const router = Router()

  router.get('/health', controller.getLiveness)
  router.get('/health/ready', controller.getReadiness)

  return router
}

export default createHealthRoutes()
