import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import L, { type LeafletMouseEvent } from 'leaflet'
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion'
import 'leaflet/dist/leaflet.css'
import type { Layout } from './Board'
import type { BoardActions, Row } from './boardStore'
import { formatAddress, formatPoint } from './coordinates'
import { Icon, Spinner } from './Icons'
import { placeControl, placeTooltip } from './mapPlacement'
import { usePinMotion } from './pinMotion'

type MapProps = {
  layout: Layout
  pins: Row[]
  active?: Row
  selected: string | null
  ready: boolean
  expanded: boolean
  board: BoardActions
  choose: (item: Row | null) => void
  preview: (key: string | null) => void
}

function markerStyle(width: number, height: number, anchorY: number) {
  return {
    createIcon() {
      // Leaflet positions the marker. React owns the image so it can fade with its row.
      const host = document.createElement('div')
      const icon = L.divIcon({
        className: 'map-marker', html: host,
        iconSize: [width, height], iconAnchor: [width / 2, anchorY],
      })
      return { host, icon }
    },
    // Reserve the marker image and a little space around its shadow.
    bounds({ x, y }: L.Point, gap: number) {
      return {
        left: x - width / 2 - gap, right: x + width / 2 + gap,
        top: y - anchorY - gap, bottom: y - anchorY + height + gap,
      }
    },
  }
}

const pinMarker = markerStyle(30, 44, 39)
const smallMarker = markerStyle(20, 29, 26)
const markerFor = (layout: Layout) => layout === 'landscape' ? smallMarker : pinMarker
const initial: Record<Layout, { center: [number, number]; zoom: number }> = {
  desktop: { center: [-37.877, 144.965], zoom: 11 },
  portrait: { center: [-37.902, 145.025], zoom: 11 },
  landscape: { center: [-37.861, 144.75], zoom: 10 },
}

function MapPin({ pin, index, active, layout, ready, board, choose, selected, preview }: {
  pin: Row; index: number
} & Pick<MapProps, 'active' | 'layout' | 'ready' | 'board' | 'choose' | 'selected' | 'preview'>) {
  const map = useMap()
  const marker = useRef<L.Marker>(null)
  const { host, icon } = useMemo(() => markerFor(layout).createIcon(), [layout])
  const present = useIsPresent()
  const { fade, removal } = usePinMotion(layout)
  const position = useMemo(() => L.latLng(pin.lat, pin.lng), [pin.lat, pin.lng])
  const primary = active?.key === pin.key
  const draggable = present && ready && pin.status !== 'saving'
  const toggle = () => choose(pin.key === selected ? null : pin)
  useEffect(() => {
    const element = marker.current?.getElement()
    if (!element) return
    element.inert = !present
    element.setAttribute('aria-label', 'Pin #' + index + '. ' + formatPoint(pin))
  }, [index, pin, layout, present])

  return (
    <Marker position={position} ref={marker} icon={icon}
      draggable={draggable} autoPan autoPanPadding={[48, 48]} autoPanOnFocus={false}
      opacity={active && !primary && layout !== 'desktop' ? 0.25 : 1}
      zIndexOffset={primary ? 1000 : 0} bubblingMouseEvents={false}
      eventHandlers={{
        click: toggle,
        mousemove: event => {
          if (!event.originalEvent.buttons && layout === 'desktop' && matchMedia('(hover: hover)').matches) {
            preview(pin.key)
          }
        },
        mouseout: () => preview(null),
        keydown: event => {
          if (event.originalEvent.key === 'Enter' || event.originalEvent.key === ' ') {
            event.originalEvent.preventDefault()
            toggle()
          }
        },
        dragstart: () => choose(null),
        drag: event => {
          const target = event.target as L.Marker
          const offset = dragOverflow(map, layout, target.getLatLng())
          // Keep the icon visible without changing Leaflet's geographic drag position.
          target.getElement()!.style.translate = offset.x || offset.y ? `${-offset.x}px ${-offset.y}px` : ''
        },
        dragend: event => {
          const target = event.target as L.Marker
          const point = target.getLatLng()
          const offset = dragOverflow(map, layout, point)
          target.getElement()!.style.translate = ''
          if (offset.x || offset.y) map.panBy(offset, { animate: false })
          const { lat, lng } = point.wrap()
          const latest = board.store.getState().pins.find(item => item.key === pin.key)
          if (latest) void board.save({ lat, lng }, latest)
        },
      }}
    >
      {createPortal(
        <motion.img src="/MapPin.svg" alt="" draggable={false} initial={false}
          animate={{ opacity: 1 }} exit={{ opacity: 0, transition: removal }} transition={fade} />,
        host,
      )}
    </Marker>
  )
}

// Leaflet covers the entire window, including the space under the list.
const creditInset = 22
function visibleBounds(map: L.Map, layout: Layout) {
  const panel = map.getContainer().parentElement!.querySelector<HTMLElement>('.pin-panel')!
  const { x: width, y: height } = map.getSize()
  const portrait = layout === 'portrait'
  const left = portrait ? 8 : panel.offsetLeft + panel.offsetWidth + 8
  const bottom = height - (portrait ? Math.ceil(parseFloat(getComputedStyle(panel).minHeight)) : 0) - creditInset
  return { left, right: width - 8, top: 8, bottom }
}

function dragOverflow(map: L.Map, layout: Layout, point: L.LatLng) {
  const area = visibleBounds(map, layout)
  const icon = markerFor(layout).bounds(map.latLngToContainerPoint(point), 0)
  return L.point(
    Math.min(0, icon.left - area.left) + Math.max(0, icon.right - area.right),
    Math.min(0, icon.top - area.top) + Math.max(0, icon.bottom - area.bottom),
  )
}

function markerBounds(map: L.Map, layout: Layout, pins: Row[], gap = 4) {
  const marker = markerFor(layout)
  return pins.map(pin => marker.bounds(map.latLngToContainerPoint(pin), gap))
}

function controlBounds(el: HTMLElement) {
  return {
    left: el.offsetLeft - 4, top: el.offsetTop - 4,
    right: el.offsetLeft + el.offsetWidth + 4, bottom: el.offsetTop + el.offsetHeight + 4,
  }
}

function MapEvents({ board, ready, choose, selected, expanded, layout, pins }: MapProps) {
  const lastCount = useRef<number | null>(null)
  function drop(point: L.LatLng) {
    if (!ready || expanded) return
    choose(null)
    const { lat, lng } = point.wrap()
    void board.save({ lat, lng })
  }
  const map = useMapEvents({
    // Tapping away from a selection dismisses it. A hover alone never blocks a drop.
    click: (event: LeafletMouseEvent) => selected ? choose(null) : drop(event.latlng),
    keydown: event => {
      if (event.originalEvent.key === 'Enter' && event.originalEvent.target === map.getContainer()) {
        event.originalEvent.preventDefault()
        const { left, right, top, bottom } = visibleBounds(map, layout)
        drop(map.containerPointToLatLng([(left + right) / 2, (top + bottom) / 2]))
      }
    },
  })
  useEffect(() => {
    const el = map.getContainer()
    el.setAttribute('aria-label', 'Map. Click to drop a pin, or use arrow keys to pan and Enter to place a pin.')
    el.setAttribute('role', 'region')
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(el)
    return () => observer.disconnect()
  }, [map])
  useLayoutEffect(() => {
    if (!ready) return
    const previous = lastCount.current
    lastCount.current = pins.length
    if (!pins.length || (previous !== null && previous >= pins.length)) return

    const { left, right, top, bottom } = visibleBounds(map, layout)
    if (previous === null) {
      // Preserve the reference framing unless a saved location would be out of view.
      const positions = pins.map(pin => L.latLng(pin.lat, pin.lng))
      const area = L.bounds([left + 16, top + 40], [right - 16, bottom - 4])
      if (positions.some(point => !area.contains(map.latLngToContainerPoint(point)))) {
        const size = map.getSize()
        map.fitBounds(L.latLngBounds(positions), {
          paddingTopLeft: [left + 22, top + 48],
          paddingBottomRight: [size.x - right + 22, size.y - bottom + 12],
          animate: false, maxZoom: map.getZoom(),
        })
      }
    } else if (previous === 0 && layout === 'portrait') {
      // Growing the empty sheet must not cover the user's first pin.
      const p = map.latLngToContainerPoint(pins[0])
      if (p.y > bottom - 8) map.panBy([0, p.y - bottom + 24], { animate: false })
    }
  }, [map, layout, pins, ready])
  return null
}

// Keep cards in the visible portion of the map, including above the phone sheet.
function Card({ pin, pins, selected, layout }: { pin: Row; pins: Row[]; selected: boolean; layout: Layout }) {
  const map = useMap()
  const reduced = useReducedMotion()
  const el = useRef<HTMLDivElement>(null)
  const { lat, lng } = pin
  const address = selected && layout !== 'landscape' ? pin.address : null

  useLayoutEffect(() => {
    L.DomEvent.disableClickPropagation(el.current!)
  }, [pin.key])

  // Keep a selection in view after rotation without fighting a manual pan or hover.
  useLayoutEffect(() => {
    if (!selected) return
    function reveal(animate: boolean) {
      const { left, right, top, bottom } = visibleBounds(map, layout)
      const target = map.latLngToContainerPoint([lat, lng])
      if (target.x < left + 18 || target.x > right - 18 || target.y < top + 42 || target.y > bottom - 8) {
        map.panBy([target.x - (left + right) / 2, target.y - (top + bottom) / 2],
          { animate, duration: 0.28 })
      }
    }
    function resize() {
      map.stop()
      reveal(false)
    }
    map.invalidateSize()
    reveal(!reduced)
    map.on('resize', resize)
    return () => { map.off('resize', resize) }
  }, [map, lat, lng, layout, selected, reduced])

  useLayoutEffect(() => {
    const card = el.current!
    const controls = map.getContainer().parentElement!.querySelectorAll<HTMLElement>('.zoom-buttons, .credits')
    function position() {
      const anchor = map.latLngToContainerPoint(pin)
      const bounds = visibleBounds(map, layout)
      const { left, right, top, bottom } = bounds
      if (anchor.x < left - 10 || anchor.y < top || anchor.x > right + 10 || anchor.y > bottom + 18) {
        card.style.visibility = 'hidden'
        return
      }
      // The 30 × 44 image already includes a transparent margin around the 24 × 36 glyph.
      const obstacles = markerBounds(map, layout, pins, layout === 'portrait' ? 2 : 4)
        .filter(r => r.right > left && r.left < right && r.bottom > top && r.top < bottom)
      controls.forEach(el => obstacles.push(controlBounds(el)))
      const fit = (adjacentOnly = false) => placeTooltip({
        bounds, anchor, layout, obstacles, adjacentOnly,
        width: Math.ceil(card.getBoundingClientRect().width), height: card.offsetHeight,
      })
      card.style.maxWidth = Math.max(0, right - left) + 'px'
      card.removeAttribute('data-compact')
      // On phones, try a short card beside the pin before searching farther away.
      let spot = fit(layout === 'portrait' && !!address)
      if (!spot && address) {
        card.setAttribute('data-compact', '')
        spot = fit()
      }
      card.style.visibility = spot ? 'visible' : 'hidden'
      if (spot) {
        card.style.left = spot.x + 'px'
        card.style.top = spot.y + 'px'
      }
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(card)
    map.on('move zoom resize moveend', position)
    return () => {
      observer.disconnect()
      map.off('move zoom resize moveend', position)
    }
  }, [map, pin, pins, layout, address])

  return <motion.div key={pin.key} ref={el} className="map-card absolute cursor-default rounded-lg bg-white px-3 pt-2 pb-3"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: reduced ? 0 : 0.05, ease: 'easeOut' }} role="tooltip">
    <strong className="block text-lg leading-[25px] font-medium">Pin #{pins.indexOf(pin) + 1}</strong>
    <span className="mt-1 flex items-center gap-1 text-xs leading-[17px] text-muted">
      <Icon name="location" size={12} className="shrink-0" />{formatPoint(pin)}
    </span>
    {address && <p className="mt-1 max-w-[214px] text-xs leading-4 wrap-anywhere text-neutral-600">
      {formatAddress(address)}
    </p>}
  </motion.div>
}

function MapControls({ layout, pins, expanded }: Pick<MapProps, 'layout' | 'pins' | 'expanded'>) {
  const map = useMap()
  const [zoom, setZoom] = useState(map.getZoom())
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) })
  const wrapper = useRef<HTMLDivElement>(null)
  useEffect(() => { L.DomEvent.disableClickPropagation(wrapper.current!) }, [])
  useLayoutEffect(() => {
    const buttons = wrapper.current!
    const credits = map.getContainer().parentElement!.querySelector<HTMLElement>('.credits')!
    // Move the controls after a gesture, without changing the map center or pin coordinates.
    function position() {
      const { left, top, bottom } = visibleBounds(map, layout)
      const obstacles = markerBounds(map, layout, pins)
      function dock(el: HTMLElement, edge: 'bottom' | 'right', right: number, lower: number) {
        const width = el.offsetWidth
        const height = el.offsetHeight
        const bounds = { left, top, right, bottom: lower }
        const { x, y } = placeControl({ bounds, width, height, obstacles }, edge)
        el.style.marginRight = right - width - x + 'px'
        el.style.marginBottom = lower - height - y + 'px'
        obstacles.push({ left: x - 4, top: y - 4, right: x + width + 4, bottom: y + height + 4 })
      }
      const width = map.getSize().x
      if (expanded) {
        credits.style.marginRight = credits.style.marginBottom = ''
        return
      }
      dock(credits, 'bottom', width, bottom + creditInset)
      dock(buttons, 'right', width - parseFloat(getComputedStyle(buttons).right), bottom - 8)
    }
    position()
    map.on('moveend resize', position)
    const observer = new ResizeObserver(position)
    observer.observe(credits)
    return () => {
      observer.disconnect()
      map.off('moveend resize', position)
    }
  }, [map, layout, pins, expanded])
  return <div ref={wrapper} className="zoom-buttons absolute flex flex-col overflow-hidden rounded-lg bg-white shadow-md">
    <button aria-label="Zoom in" disabled={zoom >= map.getMaxZoom()} onClick={() => map.zoomIn()}>
      <Icon name="plus" size={19} />
    </button>
    <button aria-label="Zoom out" disabled={zoom <= map.getMinZoom()} onClick={() => map.zoomOut()}>
      <Icon name="minus" size={19} />
    </button>
  </div>
}

// Adapt the warm road colors of the live OSM layer to the cooler Figma palette.
// The filter is scoped to the tiles so markers and controls retain their contrast.
function MapPalette() {
  return <svg width="0" height="0" aria-hidden="true" className="absolute">
    <defs>
      <filter id="pinboard-colors" colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
        <feColorMatrix in="SourceGraphic" result="land" values="
          1.94 -.22 -.76 0 .07
          .40  .68 -.16 0 .12
          .14  .38  .36 0 .16
          0    0    0   1 0" />
        <feColorMatrix in="SourceGraphic" result="roads" values="
          -.245 .765 .32 0 .17
          -.10  .65  .24 0 .23
           .07  .47  .14 0 .32
           0    0    0   1 0" />
        <feBlend in="land" in2="roads" mode="darken" />
      </filter>
    </defs>
  </svg>
}

export function PinMap(props: MapProps) {
  const { layout, pins, active, selected, expanded } = props
  const [offline, setOffline] = useState(false)
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const reduced = useReducedMotion()

  return <>
    <MapPalette />
    <MapContainer className="pin-map absolute inset-0 z-0" {...initial[layout]}
      attributionControl={false} zoomControl={false} doubleClickZoom={false} minZoom={2} maxZoom={19}
      zoomAnimation={!reduced} fadeAnimation={!reduced} worldCopyJump>
      <TileLayer key={attempt} url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19}
        eventHandlers={{
          tileload: () => setLoading(false),
          tileerror: () => { setLoading(false); setOffline(true) },
          load: event => {
            const tiles = (event.target as L.TileLayer).getContainer()?.querySelectorAll<HTMLImageElement>('img.leaflet-tile')
            if (tiles?.length) {
              setLoading(false)
              setOffline(Array.from(tiles).some(tile => tile.complete && !tile.naturalWidth))
            }
          },
        }} />
      <MapEvents {...props} />
      <MapControls {...{ layout, pins, expanded }} />
      <AnimatePresence>
        {pins.map((pin, i) => <MapPin key={pin.key} {...props} pin={pin} index={i + 1} />)}
      </AnimatePresence>
      <AnimatePresence>
        {active && !expanded && <Card pin={active} pins={pins} layout={layout} selected={active.key === selected} />}
      </AnimatePresence>
    </MapContainer>
    {loading && <div role="status" className="map-loading pointer-events-none absolute z-10 grid place-items-center">
      <div className="rounded-full bg-white p-3 shadow-md"><Spinner /><span className="sr-only">Loading map</span></div>
    </div>}
    {offline && <button className="tile-retry absolute top-3 right-3 z-10 rounded-lg bg-white px-3 py-2 text-sm shadow"
      onClick={() => { setAttempt(n => n + 1); setOffline(false); setLoading(true) }}>Map unavailable · Retry</button>}
    <div className="credits absolute right-0 z-10 bg-white/90 px-1.5 text-[11px] leading-[17px] text-neutral-700">
      © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer"
        className="underline">OpenStreetMap</a> contributors
    </div>
  </>
}
