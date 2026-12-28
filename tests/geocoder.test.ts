import { afterEach, expect, it, vi } from 'vitest'
import { createGeocoder } from '../server/geocoder.js'

const config = { url: 'https://maps.example.test/reverse', agent: 'MapPinboard/1.0 (test)' }
const melbourne = { lat: -37.81361, lng: 144.9631 }
afterEach(() => vi.restoreAllMocks())

it('coalesces simultaneous lookups, caches results and sends lon and application identity', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ display_name: 'Melbourne' }))
  const lookup = createGeocoder({ ...config, request })
  expect(await Promise.all([lookup(melbourne), lookup(melbourne)])).toEqual(['Melbourne', 'Melbourne'])
  expect(await lookup(melbourne)).toBe('Melbourne')
  expect(request).toHaveBeenCalledOnce()
  const [url, options] = request.mock.calls[0]
  expect(new URL(String(url)).searchParams.get('lon')).toBe('144.96310')
  expect(options?.headers).toMatchObject({ 'User-Agent': config.agent })
})

it('spaces distinct requests and tolerates a sea coordinate', async () => {
  const starts: number[] = []
  const lookup = createGeocoder({ ...config, request: async () => {
    starts.push(Date.now())
    return Response.json({ error: 'Unable to geocode' })
  } })
  expect(await Promise.all([lookup(melbourne), lookup({ lat: 0, lng: 0 })])).toEqual([null, null])
  expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(1000)
})

it('pauses the queue when the upstream returns 429', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 }))
  const lookup = createGeocoder({ ...config, request })
  const tasks = [lookup(melbourne), lookup({ lat: 0, lng: 0 })]
  expect((await Promise.allSettled(tasks)).every(r => r.status === 'rejected')).toBe(true)
  expect(request).toHaveBeenCalledOnce()
})
