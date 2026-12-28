import type { Pin } from '../../shared/models'

const key = (userId: string) => 'pinboard.v1.' + userId

function valid(pin: Pin) {
  return pin && typeof pin.id === 'string' && /^[0-9a-f-]{36}$/i.test(pin.id)
    && Number.isFinite(pin.lat) && Math.abs(pin.lat) <= 90
    && Number.isFinite(pin.lng) && Math.abs(pin.lng) <= 180
    && (pin.address === null || typeof pin.address === 'string')
    && typeof pin.createdAt === 'string' && typeof pin.updatedAt === 'string'
}

export function readCache(userId: string): Pin[] {
  try {
    const data = JSON.parse(localStorage.getItem(key(userId)) ?? '[]')
    return Array.isArray(data) && data.every(valid) ? data : []
  } catch {
    return []
  }
}

export function writeCache(userId: string, pins: Pin[] | null) {
  try {
    if (pins) localStorage.setItem(key(userId), JSON.stringify(pins))
    else localStorage.removeItem(key(userId))
  } catch {
    // Browsers can block storage. PostgreSQL remains authoritative.
  }
}

// Each tab can resume its own unfinished requests after a refresh. Only a matching
// revision returned by the authenticated list endpoint can trigger a lookup.
export function takeLookups(userId: string): Set<string> {
  try {
    const storageKey = key(userId) + '.lookups'
    const data = sessionStorage.getItem(storageKey)
    if (!data) return new Set()
    sessionStorage.removeItem(storageKey)
    const revisions = JSON.parse(data)
    return new Set(Array.isArray(revisions) ? revisions : [])
  } catch {
    return new Set()
  }
}

export function writeLookups(userId: string, revisions: string[]) {
  try {
    const storageKey = key(userId) + '.lookups'
    if (revisions.length) sessionStorage.setItem(storageKey, JSON.stringify(revisions))
    else sessionStorage.removeItem(storageKey)
  } catch {
    // Manual address retry still works when session storage is unavailable.
  }
}
