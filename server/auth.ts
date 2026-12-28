import { randomBytes } from 'node:crypto'
import { Router, type RequestHandler } from 'express'
import session from 'express-session'
import connectPgSimple from 'connect-pg-simple'
import { rateLimit } from 'express-rate-limit'
import { hash, verify, argon2id } from 'argon2'
import { z } from 'zod'
import type { Account } from '../shared/models.js'
import type { Database } from './db.js'
import type { Config } from './config.js'

declare module 'express-session' {
  interface SessionData {
    user: Account
  }
}

const credentials = z.object({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(128),
}).strict()

const cookieName = 'pinboard.sid'
const PgStore = connectPgSimple(session)

export function sessionHandler(db: Database, config: Config) {
  const store = new PgStore({ pool: db.pool, pruneSessionInterval: 900 })
  const middleware = session({
    store,
    name: cookieName,
    secret: config.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: config.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
  return { middleware, store }
}

export const requireUser: RequestHandler = (req, res, next) => {
  if (!req.session.user) {
    res.status(401).json({ message: 'Please log in again.' })
    return
  }
  res.locals.userId = req.session.user.id
  next()
}

export function authRoutes({ prisma }: Database) {
  const router = Router()
  // Do comparable work for a missing account and an incorrect password.
  const dummyHash = hash(randomBytes(32), { type: argon2id })
  const loginLimit = rateLimit({
    windowMs: 15 * 60_000, limit: 10,
    standardHeaders: 'draft-8', legacyHeaders: false, skipSuccessfulRequests: true,
    message: { message: 'Too many sign-in attempts. Try again in 15 minutes.' },
  })

  router.get('/me', (req, res) => {
    res.json({ user: req.session.user ?? null })
  })

  router.post('/login', loginLimit, async (req, res) => {
    const { email, password } = credentials.parse(req.body)
    const user = await prisma.user.findUnique({ where: { email } })
    const matches = await verify(user?.passwordHash ?? await dummyHash, password)
    if (!user || !matches) {
      res.status(401).json({ message: 'Incorrect email or password. Please try again.' })
      return
    }
    await new Promise<void>((resolve, reject) =>
      req.session.regenerate(err => err ? reject(err) : resolve()))
    req.session.user = { id: user.id, email: user.email }
    await new Promise<void>((resolve, reject) =>
      req.session.save(err => err ? reject(err) : resolve()))
    res.json({ user: req.session.user })
  })

  router.post('/logout', async (req, res) => {
    await new Promise<void>((resolve, reject) =>
      req.session.destroy(err => err ? reject(err) : resolve()))
    res.clearCookie(cookieName, { path: '/', httpOnly: true, sameSite: 'lax' })
    res.sendStatus(204)
  })
  return router
}
