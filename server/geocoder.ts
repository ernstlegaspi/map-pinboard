import { setTimeout as wait } from 'node:timers/promises'
import type { Coordinates } from '../shared/models.js'

export type Geocode = (point: Coordinates) => Promise<string | null>
type Config = { url: string; agent: string; request?: typeof fetch }

// One instance per server, shared across users. Only explicit pin actions enter the queue.
// https://operations.osmfoundation.org/policies/nominatim/
export function createGeocoder({ url, agent, request = fetch }: Config): Geocode {
  const cache = new Map<string, { address: string | null; expires: number }>()
  const pending = new Map<string, Promise<string | null>>()
  let queue = Promise.resolve()
  let nextStart = 0

  async function lookup(lat: string, lng: string) {
    const delay = nextStart - Date.now()
    if (delay > 0) await wait(delay)
    nextStart = Date.now() + 1100
    const endpoint = new URL(url)
    endpoint.search = new URLSearchParams({
      format: 'jsonv2', lat, lon: lng, zoom: '18', 'accept-language': 'en',
    }).toString()
    const response = await request(endpoint, {
      signal: AbortSignal.timeout(4500),
      headers: { 'User-Agent': agent, Accept: 'application/json' },
    })
    if (response.status === 429) {
      nextStart = Date.now() + 60_000
      throw new Error('Geocoder busy')
    }
    if (!response.ok) throw new Error('Geocoder unavailable')
    const result: unknown = await response.json()
    if (result && typeof result === 'object' && 'display_name' in result &&
      typeof result.display_name === 'string') {
      return result.display_name.trim().slice(0, 512) || null
    }
    return null
  }

  return async ({ lat, lng }) => {
    const x = lat.toFixed(5)
    const y = lng.toFixed(5)
    const key = x + ',' + y
    const hit = cache.get(key)
    if (hit && hit.expires > Date.now()) return hit.address
    const previous = pending.get(key)
    if (previous) return previous
    if (pending.size >= 12 || nextStart - Date.now() > 5000) throw new Error('Geocoder busy')

    const job = queue.then(async () => {
      // Stop an already queued burst if the provider asks for a pause.
      if (nextStart - Date.now() > 5000) throw new Error('Geocoder busy')
      const address = await lookup(x, y)
      if (cache.size >= 500) cache.delete(cache.keys().next().value!)
      cache.set(key, { address, expires: Date.now() + 86_400_000 })
      return address
    }).finally(() => pending.delete(key))
    pending.set(key, job)
    queue = job.then(() => undefined, () => undefined)
    return job
  }
}
