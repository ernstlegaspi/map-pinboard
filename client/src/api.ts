import type { Account, Coordinates, Pin } from '../../shared/models'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

type RequestOptions = { data?: unknown; keepalive?: boolean }

async function request<T>(url: string, method = 'GET', { data, keepalive }: RequestOptions = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/' + url, {
      method, keepalive,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(25_000),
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

export const api = {
  me: () => request<{ user: Account | null }>('auth/me'),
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
