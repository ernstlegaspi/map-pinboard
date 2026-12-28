import type { Coordinates } from '../../shared/models'

function degrees(value: number, positive: string, negative: string) {
  // Round the total first so seconds never display as 60.0.
  const tenths = Math.round(Math.abs(value) * 36_000)
  const whole = Math.floor(tenths / 36_000)
  const minutes = Math.floor(tenths / 600) % 60
  const seconds = (tenths % 600) / 10
  return `${whole}°${minutes}'${seconds.toFixed(1)}"${value < 0 ? negative : positive}`
}

export function formatPoint({ lat, lng }: Coordinates) {
  return degrees(lat, 'N', 'S') + ' ' + degrees(lng, 'E', 'W')
}

// Nominatim can return either "number, street" or "venue, number, street".
export function formatAddress(address: string, compact = false) {
  const parts = address.split(', ').filter(Boolean)
  const index = parts.slice(0, 2).findIndex(part => /^\d+[a-z]?(?:[-–/]\d+)?$/i.test(part))
  if (index >= 0 && parts[index + 1]) {
    parts.splice(index, 2, parts[index] + ' ' + parts[index + 1])
  }
  return (compact ? parts.slice(0, 2) : parts).join(', ')
}
