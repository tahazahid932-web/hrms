import { healthService } from '../services/health.service.js'

/**
 * Thin HTTP layer over the health service. Controllers never touch Prisma directly,
 * so the database client stays behind the service boundary.
 */
export function createHealthController({ service = healthService } = {}) {
  return {
    getLiveness(req, res) {
      res.status(200).json({ success: true, ...service.getLiveness() })
    },

    async getReadiness(req, res, next) {
      try {
        const result = await service.getReadiness()
        res.status(result.ready ? 200 : 503).json({ success: result.ready, ...result })
      } catch (error) {
        next(error)
      }
    },
  }
}

export const healthController = createHealthController()
export const getHealth = healthController.getLiveness
export const getReadiness = healthController.getReadiness
