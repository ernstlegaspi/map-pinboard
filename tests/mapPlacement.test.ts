import { expect, it } from 'vitest'
import { placeControl, placeTooltip } from '../client/src/mapPlacement'

const card = {
  layout: 'desktop' as const,
  width: 100, height: 50,
  anchor: { x: 200, y: 150 },
  bounds: { left: 0, top: 0, right: 400, bottom: 300 },
}

it('uses the open side when the preferred side crosses the map edge', () => {
  const anchor = { x: 365, y: 10 }
  const spot = placeTooltip({ ...card, anchor, obstacles: [] })
  expect(spot).toEqual({ x: 236, y: 0 })
})

it('finds a clear gap in a cluster even when all four direct placements are blocked', () => {
  const obstacles = [
    { left: 181, top: 107, right: 219, bottom: 159 },
    { left: 50, top: 100, right: 160, bottom: 150 },
    { left: 240, top: 100, right: 350, bottom: 150 },
    { left: 150, top: 25, right: 250, bottom: 75 },
    { left: 150, top: 170, right: 250, bottom: 235 },
  ]
  const spot = placeTooltip({ ...card, obstacles })
  expect(spot).toEqual({ x: 50, y: 50 })
  expect(placeTooltip({ ...card, obstacles: obstacles.toReversed() })).toEqual(spot)
})

it('reports when pins fill the entire map or the card exceeds the visible area', () => {
  expect(placeTooltip({ ...card, obstacles: [card.bounds] })).toBeNull()
  expect(placeTooltip({ ...card, width: 401, obstacles: [] })).toBeNull()
})

it('keeps the first landscape tooltip to the right and shifts it just enough to clear Pin #3', () => {
  const landscape = {
    layout: 'landscape' as const, width: 186, height: 66,
    anchor: { x: 574, y: 160 },
    bounds: { left: 392, top: 54, right: 888, bottom: 392 },
  }
  expect(placeTooltip({ ...landscape, obstacles: [] })).toEqual({ x: 590, y: 122 })
  const third = { left: 700, top: 176, right: 728, bottom: 213 }
  expect(placeTooltip({ ...landscape, obstacles: [third] })).toEqual({ x: 590, y: 110 })
})

const portrait = {
  layout: 'portrait' as const,
  bounds: { left: 8, top: 54, right: 406, bottom: 458 },
  obstacles: [[89, 196], [195, 301], [326, 273], [219, 409], [402, 388], [326, 469]]
    .map(([x, y]) => ({ left: x - 19, right: x + 19, top: y - 43, bottom: y + 9 })),
}

it('keeps a full card beside Pin #1 but prefers a compact card beside Pin #4 over a distant gap', () => {
  const full = { ...portrait, width: 238, height: 102, adjacentOnly: true }
  expect(placeTooltip({ ...full, anchor: { x: 89, y: 196 } })).toEqual({ x: 113, y: 126 })
  const anchor = { x: 219, y: 409 }
  expect(placeTooltip({ ...full, anchor })).toBeNull()
  expect(placeTooltip({ ...portrait, anchor, width: 186, height: 66 })).toEqual({ x: 9, y: 357 })
})

it('moves the zoom buttons above Pin #5 and the credits beside Pin #6, then restores them', () => {
  const zoom = { ...portrait, width: 36, height: 72, bounds: { ...portrait.bounds, right: 404, bottom: 450 } }
  const credits = { ...portrait, width: 160, height: 17, bounds: { ...portrait.bounds, right: 414, bottom: 480 } }
  expect(placeControl(zoom, 'right')).toEqual({ x: 368, y: 273 })
  expect(placeControl(credits, 'bottom')).toEqual({ x: 147, y: 463 })
  expect(placeControl({ ...zoom, obstacles: [] }, 'right')).toEqual({ x: 368, y: 378 })
  expect(placeControl({ ...credits, obstacles: [] }, 'bottom')).toEqual({ x: 254, y: 463 })
})

it('finds a position inside the map when an entire control edge is occupied', () => {
  const wall = { left: 360, right: 400, top: 0, bottom: 300 }
  expect(placeControl({ ...card, obstacles: [wall] }, 'right')).toEqual({ x: 260, y: 250 })
})
