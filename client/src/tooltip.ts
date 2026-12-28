import type { Layout } from './Board'

type Point = { x: number; y: number }
type Rect = { left: number; top: number; right: number; bottom: number }

type Placement = {
  bounds: Rect
  anchor: Point
  width: number
  height: number
  obstacles: Rect[]
  layout: Layout
}

export function placeTooltip({ bounds, anchor, width, height, obstacles, layout }: Placement) {
  const { left, top, right, bottom } = bounds
  const maxX = right - width
  const maxY = bottom - height
  if (maxX < left || maxY < top) return null

  // The anchor is the tip of the pin. The desktop card aligns just above its head.
  const { offset, rise, above } = {
    desktop: { offset: 29, rise: 32, above: 51 },
    portrait: { offset: 24, rise: 19, above: 51 },
    landscape: { offset: 16, rise: 13, above: 38 },
  }[layout]
  const centerX = Math.max(left, Math.min(anchor.x - width / 2, maxX))
  const sideY = Math.max(top, Math.min(anchor.y - rise - height / 2, maxY))
  const preferred = [
    { x: anchor.x + offset, y: sideY },
    { x: anchor.x - offset - width, y: sideY },
    { x: centerX, y: anchor.y - above - height },
    { x: centerX, y: anchor.y + 12 },
  ]
  const clear = preferred.find(({ x, y }) =>
    x >= left && x <= maxX && y >= top && y <= maxY &&
    obstacles.every(r => x >= r.right || x + width <= r.left || y >= r.bottom || y + height <= r.top))
  if (clear) return clear

  // In a cluster, a free slot can start at the map edge or against an obstacle.
  // Scan those horizontal bands for the closest open interval.
  const sorted = [...obstacles].sort((a, b) => a.left - b.left)
  let best: Point | null = null
  let distance = Infinity
  const bands = new Set([sideY, top, maxY, ...sorted.flatMap(r => [r.top - height, r.bottom])])
  for (const y of bands) {
    if (y < top || y > maxY || (y - sideY) ** 2 >= distance) continue
    let start = left
    function consider(end: number) {
      if (end - start < width) return
      const x = Math.max(start, Math.min(centerX, end - width))
      const score = (x - centerX) ** 2 + (y - sideY) ** 2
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
