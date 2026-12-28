import type { Account, Coordinates, Pin } from '../../shared/models'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

const requestTimeout = 25_000
type RequestOptions = { data?: unknown; keepalive?: boolean; signal?: AbortSignal }

async function request<T>(url: string, method = 'GET', { data, keepalive, signal }: RequestOptions = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/' + url, {
      method, keepalive,
      credentials: 'same-origin',
      signal: signal ?? AbortSignal.timeout(requestTimeout),
      headers: data ? { 'X-Pinboard': '1', 'Content-Type': 'application/json' } : { 'X-Pinboard': '1' },
      body: data ? JSON.stringify(data) : undefined,
    })
  } catch {
    throw new ApiError(0, 'Unable to reach the server. Check your connection and try again.')
  }
  if (response.status === 204) return undefined as T
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload) {
    throw new ApiError(response.status, payload?.message || 'Unable to complete the request. Try again.')
  }
  return payload
}

function waitForRetry(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

// A sleeping API can outlast the proxy's timeout. Only retry the read-only
// session check. Some hosts return a temporary HTML page with status 200.
async function readSession(signal: AbortSignal) {
  const deadline = Date.now() + 75_000
  let delay = 1_000
  for (;;) {
    signal.throwIfAborted()
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const timeout = AbortSignal.timeout(Math.min(requestTimeout, remaining))
    try {
      return await request<{ user: Account | null }>('auth/me', 'GET', {
        signal: AbortSignal.any([signal, timeout]),
      })
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof ApiError) || ![0, 200, 408, 502, 503, 504].includes(error.status)) throw error
      if (Date.now() + delay >= deadline) break
      await waitForRetry(delay, signal)
      delay = Math.min(2 * delay, 8_000)
    }
  }
  throw new ApiError(0, 'We couldn’t connect to Map Pinboard. Check your connection and try again.')
}

export const api = {
  me: readSession,
  login: (email: string, password: string) => request<{ user: Account }>('auth/login', 'POST', { data: { email, password } }),
  logout: () => request<void>('auth/logout', 'POST'),
  list: () => request<{ pins: Pin[] }>('pins'),
  add: (point: Coordinates) => request<{ pin: Pin }>('pins', 'POST', { data: point }),
  move: (id: string, point: Coordinates) => request<{ pin: Pin }>('pins/' + id, 'PATCH', { data: point }),
  // Navigation can otherwise cancel a pending lookup and report a spurious failure.
  resolve: (id: string) => request<{ pin: Pin }>('pins/' + id + '/address', 'POST', { keepalive: true }),
  remove: (id: string) => request<void>('pins/' + id, 'DELETE'),
}

export function messageOf(error: unknown) {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.'
}
