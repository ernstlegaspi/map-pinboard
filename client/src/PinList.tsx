import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Icon, Spinner } from './Icons'
import type { Layout } from './Board'
import type { BoardActions, Row } from './boardStore'
import { formatAddress, formatPoint } from './coordinates'
import { usePinMotion } from './pinMotion'

interface Props {
  layout: Layout
  pins: Row[]
  activeKey?: string
  selectedKey: string | null
  phase: 'loading' | 'ready' | 'failed'
  ready: boolean
  board: BoardActions
  expanded: boolean
  setExpanded: (value: boolean) => void
  choose: (pin: Row | null) => void
  preview: (key: string | null) => void
}

function SheetHandle({ expanded, setExpanded }: Pick<Props, 'expanded' | 'setExpanded'>) {
  const drag = useRef({ y: 0, delta: 0, height: 0, moved: false })
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return
    const button = event.currentTarget
    button.setPointerCapture(event.pointerId)
    drag.current = { y: event.clientY, delta: 0, height: button.parentElement!.offsetHeight, moved: false }
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const current = drag.current
    current.delta = current.y - event.clientY
    if (Math.abs(current.delta) < 5 && !current.moved) return
    current.moved = true
    const panel = event.currentTarget.parentElement!
    panel.style.transition = 'none'
    panel.style.height = current.height + current.delta + 'px'
  }
  function end(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || (event.type !== 'pointercancel' && event.button !== 0)) return
    const panel = event.currentTarget.parentElement!
    panel.style.removeProperty('transition')
    panel.style.removeProperty('height')
    if (event.type === 'pointercancel') return
    const { moved, delta } = drag.current
    // Mobile browsers can suppress a synthetic click immediately after a swipe.
    if (!moved) setExpanded(!expanded)
    else if (Math.abs(delta) > 35) setExpanded(delta > 0)
  }
  return (
    <button aria-expanded={expanded} aria-controls="pin-rows"
      aria-label={expanded ? 'Collapse Pin Lists' : 'Expand Pin Lists'}
      className="sheet-handle relative w-full touch-none text-left select-none"
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onClick={event => { if (event.detail === 0) setExpanded(!expanded) }}>
      <span className="absolute top-2.5 left-1/2 h-1 w-[100px] -translate-x-1/2 rounded-full bg-[#e5e5e7]" />
      Pin Lists
    </button>
  )
}

function Placeholder({ phase, search }: { phase: Props['phase']; search: boolean }) {
  const iconGap = search ? 'mt-5' : 'mt-2.5'
  return <div role="status" className="placeholder flex flex-col items-center text-center text-muted">
    {phase === 'loading' ? <Spinner /> : (
      <Icon name={search ? 'search' : 'outline'} className={phase === 'ready' ? 'text-[#89898a]' : undefined} />
    )}
    <p className={`text-base leading-[22px] font-semibold ${phase === 'loading' ? 'mt-3' : iconGap}`}>
      {phase === 'loading' ? 'Just a moment...' : phase === 'failed' ? 'Couldn’t load pins' : 'No Result Found'}
    </p>
    {phase === 'ready' && (
      <p className={`text-xs leading-[17px] ${search ? 'mt-1' : 'mt-0.5'}`}>Your map pin list will show in here.</p>
    )}
  </div>
}

function Address({ pin, index, ready, selected, retry }: {
  pin: Row; index: number; ready: boolean; selected: boolean; retry: () => void
}) {
  const label = pin.status === 'saving' ? 'Saving…' : pin.status === 'locating' ? 'Finding address…' : ''
  if (pin.address || label) {
    const summary = pin.address ? formatAddress(pin.address, true) : label
    return (
      <span className="pin-address block truncate text-xs leading-[17px] text-muted" title={pin.address ?? undefined}>
        {summary}
        {selected && pin.address && <span className="hidden">{formatAddress(pin.address).slice(summary.length)}</span>}
      </span>
    )
  }
  return <button className="relative z-10 block text-left text-xs leading-[17px] text-primary hover:underline"
    aria-label={'Retry address for Pin #' + index} disabled={!ready} onClick={retry}>No address · Retry</button>
}

export function PinList({ layout, pins, activeKey, selectedKey, ready, phase,
  board, expanded, setExpanded, choose, preview }: Props) {
  const portrait = layout === 'portrait'
  const { fade, removal } = usePinMotion(layout)
  const [confirm, setConfirm] = useState<{ key: string; height: number } | null>(null)
  const [deletedLastPin, setDeletedLastPin] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const previousSize = useRef(0)

  useEffect(() => {
    if (pins.length > previousSize.current && pins.at(-1)?.status === 'saving') {
      list.current?.scrollTo({ top: list.current.scrollHeight })
    }
    // A new or restored pin ends the portrait deletion completion state.
    if (!previousSize.current && pins.length) setDeletedLastPin(false)
    previousSize.current = pins.length
  }, [pins])

  useLayoutEffect(() => {
    if (!selectedKey) return
    const rows = list.current
    const row = rows?.querySelector<HTMLElement>('.pin-row[data-selected="true"]')
    if (!rows || !row) return
    // Measure after wrapping, including late addresses and changes in sheet height.
    const observer = new ResizeObserver(() => {
      const top = row.offsetTop
      const bottom = top + row.offsetHeight
      const next = Math.min(top, Math.max(rows.scrollTop, bottom - rows.clientHeight))
      // WebKit can interrupt a smooth scroll when switching between distant markers.
      if (next !== rows.scrollTop) rows.scrollTo({ top: next, behavior: layout === 'landscape' ? 'instant' : 'auto' })
    })
    observer.observe(row)
    observer.observe(rows)
    return () => observer.disconnect()
  }, [selectedKey, layout])

  function cancel(element: HTMLElement) {
    const row = element.closest('li')
    setConfirm(null)
    requestAnimationFrame(() => row?.querySelector<HTMLButtonElement>('.delete-button')?.focus({ preventScroll: true }))
  }

  function remove(pin: Row) {
    setConfirm(null)
    if (pin.key === activeKey || pin.key === selectedKey) choose(null)
    void board.remove(pin)
    if (pins.length === 1) {
      setDeletedLastPin(true)
      setExpanded(false)
    }
  }

  return (
    <aside className="pin-panel absolute z-20 flex flex-col overflow-hidden bg-white" aria-label="Pin list">
      {portrait ? <SheetHandle {...{ expanded, setExpanded }} /> : <h2>Pin Lists</h2>}
      <ul id="pin-rows" className="pin-rows relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain motion-safe:scroll-smooth"
        ref={list} aria-busy={phase === 'loading'} onMouseLeave={() => preview(null)}>
        <AnimatePresence initial={false} mode="popLayout">
          {!pins.length && (
            <motion.li key={'empty-' + phase} initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: deletedLastPin ? removal : fade }}
              exit={{ opacity: 0 }} transition={fade}>
              <Placeholder phase={phase} search={layout === 'desktop' || (portrait && deletedLastPin)} />
            </motion.li>
          )}
          {pins.map((pin, i) => {
            const number = i + 1
            const title = 'Pin #' + number
            const busy = !ready || pin.status === 'saving'
            const asking = confirm?.key === pin.key
            return (
              <motion.li key={pin.key} layout="position" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: removal }} transition={{ duration: 0.18, opacity: fade }}
                style={asking ? { minHeight: confirm.height } : undefined}
                className="pin-row relative flex items-center" data-active={activeKey === pin.key}
                data-selected={selectedKey === pin.key}
                onMouseEnter={() => {
                  if (layout === 'desktop' && matchMedia('(hover: hover)').matches) preview(pin.key)
                }}
                onMouseLeave={() => preview(null)}
                onKeyDown={event => {
                  if (event.key === 'Escape' && asking) {
                    event.preventDefault()
                    cancel(event.currentTarget)
                  }
                }}
                onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    if (asking && event.relatedTarget) setConfirm(null)
                    preview(null)
                  }
                }}>
                <span aria-hidden="true" className="pin-badge grid shrink-0 place-items-center rounded-full">#{number}</span>
                {asking ? (
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-2" role="group" aria-label={'Delete ' + title + '?'}>
                    <p className="text-sm font-medium">Delete {title}?</p>
                    <div className="flex shrink-0 gap-2">
                      <button className="min-h-11 rounded-md bg-danger px-3 py-2 text-sm font-medium text-white hover:bg-red-700"
                        onClick={() => remove(pin)}>Delete</button>
                      <button autoFocus className="min-h-11 rounded-md px-2 py-2 text-sm text-neutral-600 hover:bg-neutral-100"
                        onClick={event => cancel(event.currentTarget)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <button className="row-target block text-left" aria-pressed={selectedKey === pin.key}
                        aria-label={'Show ' + title + ' on map'}
                        onFocus={e => { if (e.target.matches(':focus-visible')) preview(pin.key) }}
                        onClick={() => choose(pin)}>
                        <span className="block text-lg leading-[25px] font-medium">{title}</span>
                        <span className="flex items-center gap-1 text-xs leading-[17px] whitespace-nowrap text-muted">
                          <Icon name="location" size={12} />{formatPoint(pin)}
                        </span>
                      </button>
                      <Address {...{ pin, index: number, ready }} selected={selectedKey === pin.key}
                        retry={() => void board.resolveAddress(pin)} />
                    </div>
                    <button className="delete-button relative z-10 grid size-10 shrink-0 place-items-center rounded-full
                      border border-[#d8d8da] bg-white text-[#ff3838] transition-colors hover:border-red-200
                      hover:bg-red-50 disabled:opacity-50" aria-label={'Delete ' + title} disabled={busy}
                      onClick={event => {
                        // Keep Cancel over the trash target even when the original address wraps.
                        setConfirm({ key: pin.key, height: event.currentTarget.closest('li')!.offsetHeight })
                      }}>
                      <Icon name="trash" />
                    </button>
                  </>
                )}
              </motion.li>
            )
          })}
        </AnimatePresence>
      </ul>
      <span className="sr-only" role="status">{pins.length} saved {pins.length === 1 ? 'pin' : 'pins'}</span>
    </aside>
  )
}
