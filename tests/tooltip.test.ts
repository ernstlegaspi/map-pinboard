import { expect, it } from 'vitest'
import { placeTooltip } from '../client/src/tooltip'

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
