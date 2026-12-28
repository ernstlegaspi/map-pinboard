import type { Layout } from './Board'

type Point = { x: number; y: number }
type Rect = { left: number; top: number; right: number; bottom: number }

type Space = {
  bounds: Rect
  width: number
  height: number
  obstacles: Rect[]
}

type Placement = Space & {
  anchor: Point
  layout: Layout
  adjacentOnly?: boolean
}

export function placeTooltip({ bounds, anchor, width, height, obstacles, layout, adjacentOnly }: Placement) {
  const { left, top, right, bottom } = bounds
  const maxX = right - width
  const maxY = bottom - height
  if (maxX < left || maxY < top) return null

  // The anchor is the tip of the pin. The desktop card aligns just above its head.
  const { offset, rise, above } = {
    desktop: { offset: 29, rise: 32, above: 51 },
    portrait: { offset: 24, rise: 19, above: 51 },
    landscape: { offset: 16, rise: 5, above: 38 },
  }[layout]
  const centerX = Math.max(left, Math.min(anchor.x - width / 2, maxX))
  const sideY = Math.max(top, Math.min(anchor.y - rise - height / 2, maxY))
  const preferred = [
    { x: anchor.x + offset, y: sideY },
    { x: anchor.x - offset - width, y: sideY },
    { x: centerX, y: anchor.y - above - height },
    { x: centerX, y: anchor.y + 12 },
  ]
  for (const { x, y } of preferred) {
    if (x < left || x > maxX || y < top || y > maxY) continue
    if (obstacles.every(r => x >= r.right || x + width <= r.left || y >= r.bottom || y + height <= r.top)) {
      return { x, y }
    }
    // In landscape a small vertical adjustment can keep the card beside its marker.
    if (layout === 'landscape' && y === sideY) {
      const strip = {
        left: x, right: x + width,
        top: Math.max(top, y - offset), bottom: Math.min(bottom, y + height + offset),
      }
      const nearby = nearestSpace({ bounds: strip, width, height, obstacles }, { x, y })
      if (nearby) return nearby
    }
  }
  if (adjacentOnly) return null
  return nearestSpace({ bounds, width, height, obstacles }, { x: centerX, y: sideY })
}

// Keep controls against their usual edge, moving inward only if the whole edge is occupied.
export function placeControl(space: Space, edge: 'bottom' | 'right') {
  const { bounds, width, height } = space
  const corner = { x: bounds.right - width, y: bounds.bottom - height }
  const strip = edge === 'right' ? { ...bounds, left: corner.x } : { ...bounds, top: corner.y }
  const dock = nearestSpace({ ...space, bounds: strip }, corner)
  return dock ?? nearestSpace(space, corner) ?? corner
}

function nearestSpace({ bounds, width, height, obstacles }: Space, target: Point) {
  const { left, top, right, bottom } = bounds
  const maxY = bottom - height
  const maxX = right - width
  if (maxX < left || maxY < top) return null
  if (obstacles.every(r => target.x >= r.right || target.x + width <= r.left ||
    target.y >= r.bottom || target.y + height <= r.top)) return target
  // In a cluster, a free slot can start at the map edge or against an obstacle.
  // Scan those horizontal bands for the closest open interval.
  const sorted = [...obstacles].sort((a, b) => a.left - b.left)
  let best: Point | null = null
  let distance = Infinity
  const bands = new Set([target.y, top, maxY, ...sorted.flatMap(r => [r.top - height, r.bottom])])
  for (const y of bands) {
    if (y < top || y > maxY || (y - target.y) ** 2 >= distance) continue
    let start = left
    function consider(end: number) {
      if (end - start < width) return
      const x = Math.max(start, Math.min(target.x, end - width))
      const score = (x - target.x) ** 2 + (y - target.y) ** 2
      if (score < distance) {
        best = { x, y }
        distance = score
      }
    }
    for (const r of sorted) {
      if (y >= r.bottom || y + height <= r.top) continue
      consider(Math.min(r.left, right))
      start = Math.max(start, r.right)
      if (start > maxX) break
    }
    consider(right)
  }
  return best
}
