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
import { placeTooltip } from './tooltip'
import { usePinFade } from './usePinFade'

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
    bounds({ x, y }: L.Point) {
      return {
        left: x - width / 2 - 4, right: x + width / 2 + 4,
        top: y - anchorY - 4, bottom: y - anchorY + height + 4,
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
  const marker = useRef<L.Marker>(null)
  const { host, icon } = useMemo(() => markerFor(layout).createIcon(), [layout])
  const present = useIsPresent()
  const fade = usePinFade()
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
      opacity={active && !primary && layout !== 'desktop' ? 0.4 : 1}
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
        dragend: event => {
          const { lat, lng } = (event.target as L.Marker).getLatLng().wrap()
          const latest = board.store.getState().pins.find(item => item.key === pin.key)
          if (latest) void board.save({ lat, lng }, latest)
        },
      }}
    >
      {createPortal(
        <motion.img src="/MapPin.svg" alt="" draggable={false} initial={false}
          animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade} />,
        host,
      )}
    </Marker>
  )
}

// Leaflet covers the entire window, including the space under the list.
function visibleBounds(map: L.Map, layout: Layout) {
  const panel = map.getContainer().parentElement!.querySelector<HTMLElement>('.pin-panel')!
  const { x: width, y: height } = map.getSize()
  const portrait = layout === 'portrait'
  const left = portrait ? 8 : panel.offsetLeft + panel.offsetWidth + 8
  const bottom = height - (portrait ? parseFloat(getComputedStyle(panel).minHeight) : 0) - 22
  return { left, right: width - 8, top: 8, bottom }
}

function MapEvents({ board, ready, choose, expanded, layout, pins }: MapProps) {
  const lastCount = useRef<number | null>(null)
  function drop(point: L.LatLng) {
    if (!ready || expanded) return
    choose(null)
    const { lat, lng } = point.wrap()
    void board.save({ lat, lng })
  }
  const map = useMapEvents({
    click: (event: LeafletMouseEvent) => drop(event.latlng),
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

  // Only a deliberate selection may pan the map. A hover never moves the pins.
  useLayoutEffect(() => {
    if (!selected) return
    const { left, right, top, bottom } = visibleBounds(map, layout)
    const target = map.latLngToContainerPoint([lat, lng])
    if (target.x < left + 18 || target.x > right - 18 || target.y < top + 42 || target.y > bottom - 8) {
      map.panBy([target.x - (left + right) / 2, target.y - (top + bottom) / 2],
        { animate: !reduced, duration: 0.28 })
    }
  }, [map, lat, lng, layout, selected, reduced])

  useLayoutEffect(() => {
    const card = el.current!
    const marker = markerFor(layout)
    const controls = map.getContainer().querySelector<HTMLElement>('.zoom-buttons')
    function position() {
      const anchor = map.latLngToContainerPoint(pin)
      const bounds = visibleBounds(map, layout)
      const { left, right, top, bottom } = bounds
      if (anchor.x < left - 10 || anchor.y < top || anchor.x > right + 10 || anchor.y > bottom + 18) {
        card.style.visibility = 'hidden'
        return
      }
      const obstacles = pins.map(p => marker.bounds(map.latLngToContainerPoint(p)))
        .filter(r => r.right > left && r.left < right && r.bottom > top && r.top < bottom)
      if (controls) obstacles.push({
        left: controls.offsetLeft - 4, top: controls.offsetTop - 4,
        right: controls.offsetLeft + controls.offsetWidth + 4, bottom: controls.offsetTop + controls.offsetHeight + 4,
      })
      const fit = () => placeTooltip({
        bounds, anchor, layout, obstacles, width: Math.ceil(card.getBoundingClientRect().width), height: card.offsetHeight,
      })
      card.style.maxWidth = Math.max(0, right - left) + 'px'
      card.removeAttribute('data-compact')
      let spot = fit()
      if (!spot && selected && pin.address) {
        // Keep the full address in the selected row if only the short card fits.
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
    map.on('move zoom resize', position)
    return () => {
      observer.disconnect()
      map.off('move zoom resize', position)
    }
  }, [map, pin, pins, layout, selected])

  return <motion.div key={pin.key} ref={el} className="map-card pointer-events-none absolute rounded-lg bg-white px-3 pt-2 pb-3"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: reduced ? 0 : 0.05, ease: 'easeOut' }} role="tooltip">
    <strong className="block text-lg leading-[25px] font-medium">Pin #{pins.indexOf(pin) + 1}</strong>
    <span className="mt-1 flex items-center gap-1 text-xs leading-[17px] text-muted">
      <Icon name="location" size={12} />{formatPoint(pin)}
    </span>
    {selected && pin.address && <p className="mt-1 max-w-[214px] text-xs leading-4 wrap-anywhere text-neutral-600">
      {formatAddress(pin.address)}
    </p>}
  </motion.div>
}

function MapControls() {
  const map = useMap()
  const [zoom, setZoom] = useState(map.getZoom())
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) })
  const wrapper = useRef<HTMLDivElement>(null)
  useEffect(() => { L.DomEvent.disableClickPropagation(wrapper.current!) }, [])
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
      <AnimatePresence>
        {pins.map((pin, i) => <MapPin key={pin.key} {...props} pin={pin} index={i + 1} />)}
      </AnimatePresence>
      <AnimatePresence>
        {active && !expanded && <Card pin={active} pins={pins} layout={layout} selected={active.key === selected} />}
      </AnimatePresence>
      <MapControls />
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
