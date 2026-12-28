import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { resolve } from 'node:path'
import { ZodError } from 'zod'
import type { Config } from './config.js'
import type { Database } from './db.js'
import { authRoutes, requireUser, sessionHandler } from './auth.js'
import { createGeocoder, type Geocode } from './geocoder.js'
import { pinRoutes } from './pins.js'

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof ZodError || error.type === 'entity.parse.failed') {
    res.status(400).json({ message: 'Check the details and try again.' })
  } else if (error.code === 'P2025') {
    res.status(404).json({ message: 'Pin not found.' })
  } else if (error.status === 413) {
    res.status(413).json({ message: 'Request too large.' })
  } else if (error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ message: 'Invalid request.' })
  } else {
    console.error('Request failed:', error.name, error.code)
    res.status(500).json({ message: 'Something went wrong. Please try again.' })
  }
}

export function createApp(db: Database, config: Config, lookup?: Geocode) {
  const app = express()
  const { middleware, store } = sessionHandler(db, config)
  const geocode = lookup ?? createGeocoder({
    url: config.NOMINATIM_URL, agent: config.GEOCODER_AGENT,
  })
  if (config.TRUST_PROXY_HOPS) app.set('trust proxy', config.TRUST_PROXY_HOPS)
  app.disable('x-powered-by')
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'https://tile.openstreetmap.org'],
        'upgrade-insecure-requests': config.NODE_ENV === 'production' ? [] : null,
        'frame-ancestors': ["'none'"],
      },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: config.NODE_ENV === 'production' ? undefined : false,
  }))

  app.get('/api/health', async (_req, res) => {
    await db.prisma.$queryRaw`SELECT 1`
    res.json({ status: 'ok' })
  })

  // No cross-origin API access. A form post cannot supply our custom header.
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.get('origin')
      const expected = config.APP_ORIGIN || req.protocol + '://' + req.get('host')
      if (req.get('x-pinboard') !== '1' || (origin && origin !== expected) ||
        req.get('sec-fetch-site') === 'cross-site') {
        res.status(403).json({ message: 'Request origin not allowed.' })
        return
      }
    }
    next()
  }, express.json({ limit: '8kb' }), middleware)

  app.use('/api/auth', authRoutes(db))
  app.use('/api/pins', requireUser, rateLimit({
    windowMs: 60_000, limit: 150, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.userId,
    message: { message: 'Please wait a moment and try again.' },
  }), pinRoutes(db, geocode))
  app.use('/api', (_req, res) => res.status(404).json({ message: 'Not found.' }))

  const client = resolve('dist/client')
  app.use('/assets', express.static(resolve(client, 'assets'), { immutable: true, maxAge: '1y' }))
  app.use(express.static(client, { index: false }))
  app.get('/', (_req, res) => res.sendFile(resolve(client, 'index.html')))
  app.use(handleError)
  return { app, close: () => store.close() }
}
