import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '../client/src/api'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('backs off through network errors, gateway failures and a temporary HTML startup page', async () => {
  const request = vi.mocked(fetch)
    .mockRejectedValueOnce(new TypeError('Network error'))
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(new Response('<html>Starting</html>'))
    .mockResolvedValueOnce(new Response(null, { status: 504 }))
    .mockResolvedValueOnce(Response.json({ user: null }))
  const result = api.me(new AbortController().signal)
  for (const [i, delay] of [1000, 2000, 4000, 8000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1)
    expect(request).toHaveBeenCalledTimes(i + 1)
    await vi.advanceTimersByTimeAsync(1)
  }
  await expect(result).resolves.toEqual({ user: null })
  expect(request).toHaveBeenCalledTimes(5)
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe('/api/auth/me')
    expect(options?.method).toBe('GET')
  }
})

it('allows a minute to wake up and stops within the startup budget', async () => {
  const request = vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: 503 }))
  const result = api.me(new AbortController().signal)
  await vi.advanceTimersByTimeAsync(60_000)
  const afterMinute = request.mock.calls.length
  const failure = expect(result).rejects.toThrow('We couldn’t connect')
  await vi.advanceTimersByTimeAsync(15_000)
  await failure
  expect(request.mock.calls.length).toBeGreaterThan(afterMinute)
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels a delayed session check when a different check supersedes it', async () => {
  const request = vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
  const controller = new AbortController()
  const result = api.me(controller.signal)
  await vi.advanceTimersByTimeAsync(500)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(75_000)
  expect(request).toHaveBeenCalledOnce()
})

it.each([401, 403, 429, 500])('passes status %i through immediately', async status => {
  const request = vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status }))
  await expect(api.me(new AbortController().signal)).rejects.toMatchObject({ status })
  expect(request).toHaveBeenCalledOnce()
})

it('never automatically repeats a sign-in or pin mutation', async () => {
  const request = vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: 503 }))
  const point = { lat: -37.81, lng: 144.96 }
  const calls = [api.login('user@example.test', 'test'), api.add(point), api.move('id', point), api.remove('id')]
  const results = await Promise.allSettled(calls)
  await vi.advanceTimersByTimeAsync(75_000)
  expect(results.every(r => r.status === 'rejected')).toBe(true)
  expect(request).toHaveBeenCalledTimes(calls.length)
})
