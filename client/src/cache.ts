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
