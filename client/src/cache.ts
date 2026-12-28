import type { Pin } from '../../shared/models'

const prefix = 'pinboard.v1.'
const key = (userId: string) => prefix + userId

// A session can expire while the app is closed. Only keep the confirmed owner's
// snapshot and interrupted lookups, even if the previous owner never logged out.
export function clearStalePins(userId?: string) {
  let removedSharedPins = false
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[name]
      const keep = userId && key(userId) + (name === 'sessionStorage' ? '.lookups' : '')
      for (const entry of Object.keys(storage)) {
        if (!entry.startsWith(prefix) || entry === keep) continue
        storage.removeItem(entry)
        if (name === 'localStorage') removedSharedPins = true
      }
    } catch {
      // Either storage area can be unavailable independently.
    }
  }
  return removedSharedPins
}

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

export function writeCache(userId: string, pins: Pin[]) {
  try {
    localStorage.setItem(key(userId), JSON.stringify(pins))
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
