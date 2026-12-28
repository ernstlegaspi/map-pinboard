import 'dotenv/config'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { randomUUID } from 'node:crypto'
import { hash } from 'argon2'
import { createApp } from '../server/app.js'
import { readConfig } from '../server/config.js'
import { connectDatabase } from '../server/db.js'
import type { Geocode } from '../server/geocoder.js'

const config = readConfig()
const db = connectDatabase(config.DATABASE_URL)
const lookup = vi.fn<Geocode>().mockResolvedValue('Flinders Street, Melbourne')
const { app, close } = createApp(db, { ...config, NODE_ENV: 'test', APP_ORIGIN: undefined }, lookup)
const alice = request.agent(app)
const bob = request.agent(app)
const credentials = () => ({ email: randomUUID() + '@example.test', password: randomUUID() })
const a = credentials()
const b = credentials()
const header = { 'X-Pinboard': '1' }
const point = { lat: -37.818, lng: 144.967 }
const login = '/api/auth/login'
const ids: string[] = []

beforeAll(async () => {
  for (const account of [a, b]) {
    const user = await db.prisma.user.create({
      data: { email: account.email, passwordHash: await hash(account.password) },
    })
    ids.push(user.id)
  }
})

afterAll(async () => {
  await alice.post('/api/auth/logout').set(header)
  await bob.post('/api/auth/logout').set(header)
  await db.prisma.user.deleteMany({ where: { id: { in: ids } } })
  close()
  await db.close()
})

describe('authentication and CSRF', () => {
  it('reports a signed-out session and blocks unauthenticated reads', async () => {
    await request(app).get('/api/health').expect(200)
    await request(app).get('/api/auth/me').expect(200, { user: null })
    await request(app).get('/api/pins').expect(401)
    await request(app).post(login).send(a).expect(403)
    await request(app).post(login).set(header).set('Origin', 'https://elsewhere.test').send(a).expect(403)
    await request(app).post(login).set(header).send({ ...a, password: 'wrong' }).expect(401)
    await request(app).post(login).set(header).send({ email: 'not an email' }).expect(400)
  })

  it('sets a cookie, returns a safe profile and revokes the session on logout', async () => {
    const agent = request.agent(app)
    const res = await agent.post(login).set(header).send(a).expect(200)
    const cookie = res.headers['set-cookie'][0]
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect(res.body).toEqual({ user: { email: a.email, id: ids[0] } })
    await agent.get('/api/auth/me').expect(200, res.body)
    await agent.post('/api/auth/logout').set(header).expect(204)
    await request(app).get('/api/pins').set('Cookie', cookie.split(';')[0]).expect(401)
  })
})

describe('owner-scoped pin actions', () => {
  beforeAll(async () => {
    await alice.post(login).set(header).send(a).expect(200)
    await bob.post(login).set(header).send(b).expect(200)
  })

  it('validates coordinates and rejects client-supplied owners and addresses', async () => {
    for (const invalid of [{}, { lat: 91, lng: 10 }, { lat: 2, lng: -181 }, { ...point, userId: ids[1] },
      { ...point, address: 'Fake' }, { ...point, lat: '-22' }]) {
      await alice.post('/api/pins').set(header).send(invalid).expect(400)
    }
    await alice.delete('/api/pins/invalid-id').set(header).expect(400)
  })

  it('adds, resolves, moves and deletes without exposing other users’ pins', async () => {
    const { body: { pin } } = await alice.post('/api/pins').set(header).send(point).expect(201)
    expect(pin).toMatchObject({ ...point, address: null })
    expect(pin).not.toHaveProperty('userId')
    const url = '/api/pins/' + pin.id
    await bob.get('/api/pins').expect(200, { pins: [] })
    await bob.patch(url).set(header).send(point).expect(404)
    await bob.post(url + '/address').set(header).expect(404)
    await bob.delete(url).set(header).expect(404)
    const resolved = await alice.post(url + '/address').set(header).expect(200)
    expect(resolved.body.pin.address).toBe('Flinders Street, Melbourne')
    await alice.post(url + '/address').set(header).expect(200)
    expect(lookup).toHaveBeenCalledTimes(1)
    const moved = await alice.patch(url).set(header).send({ lat: 0, lng: 0 }).expect(200)
    expect(moved.body.pin).toMatchObject({ lat: 0, lng: 0, address: null })
    await alice.get('/api/pins').expect(200, { pins: [moved.body.pin] })
    await alice.delete(url).set(header).expect(204)
    await alice.get('/api/pins').expect(200, { pins: [] })
  })

  it('keeps a saved pin when the provider fails and ignores an obsolete address', async () => {
    const { body: { pin } } = await alice.post('/api/pins').set(header).send(point).expect(201)
    const url = '/api/pins/' + pin.id
    lookup.mockRejectedValueOnce(new Error('offline'))
    await alice.post(url + '/address').set(header).expect(503)
    await alice.get('/api/pins').expect(200, { pins: [pin] })

    const started = Promise.withResolvers<void>()
    const delayed = Promise.withResolvers<string>()
    lookup.mockImplementationOnce(() => {
      started.resolve()
      return delayed.promise
    })
    const old = alice.post(url + '/address').set(header).then(res => res.body.pin)
    await started.promise
    await alice.patch(url).set(header).send({ lat: 12, lng: 34 }).expect(200)
    delayed.resolve('Outdated address')
    expect(await old).toMatchObject({ lat: 12, lng: 34, address: null })
    await alice.delete(url).set(header).expect(204)
  })
})
