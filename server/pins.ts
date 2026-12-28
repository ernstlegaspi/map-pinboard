import { Router } from 'express'
import { z } from 'zod'
import type { Database } from './db.js'
import type { Geocode } from './geocoder.js'

const coords = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).strict()
const id = z.uuid()
const select = {
  id: true, lat: true, lng: true, address: true, createdAt: true, updatedAt: true,
} as const

export function pinRoutes({ prisma }: Database, geocode: Geocode) {
  const router = Router()

  router.get('/', async (_req, res) => {
    const pins = await prisma.pin.findMany({
      where: { userId: res.locals.userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select,
    })
    res.json({ pins })
  })

  // The pin is durable before the browser asks for its address.
  router.post('/', async (req, res) => {
    const point = coords.parse(req.body)
    const pin = await prisma.pin.create({
      data: { ...point, userId: res.locals.userId },
      select,
    })
    res.status(201).json({ pin })
  })

  router.patch('/:id', async (req, res) => {
    const point = coords.parse(req.body)
    const pin = await prisma.pin.update({
      where: { id: id.parse(req.params.id), userId: res.locals.userId },
      data: { ...point, address: null },
      select,
    })
    res.json({ pin })
  })

  router.post('/:id/address', async (req, res) => {
    const where = { id: id.parse(req.params.id), userId: res.locals.userId }
    const pin = await prisma.pin.findUniqueOrThrow({ where, select })
    if (pin.address) {
      res.json({ pin })
      return
    }
    let address
    try {
      address = await geocode(pin)
    } catch {
      res.status(503).json({ message: 'Address unavailable. Your pin is saved.' })
      return
    }
    // A response for the previous position must never overwrite a drag or a delete.
    if (address) {
      await prisma.pin.updateMany({
        where: { ...where, updatedAt: pin.updatedAt, lat: pin.lat, lng: pin.lng },
        data: { address },
      })
    }
    const current = await prisma.pin.findUniqueOrThrow({ where, select })
    res.json({ pin: current })
  })

  router.delete('/:id', async (req, res) => {
    await prisma.pin.delete({
      where: { id: id.parse(req.params.id), userId: res.locals.userId },
    })
    res.sendStatus(204)
  })

  return router
}
