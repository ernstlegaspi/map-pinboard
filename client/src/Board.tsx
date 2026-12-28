import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import type { Account } from '../../shared/models'
import { api, messageOf } from './api'
import { createBoard, type Row } from './boardStore'
import { Icon } from './Icons'
import { PinList } from './PinList'
import { PinMap } from './PinMap'
import { sheetMotion } from './pinMotion'
import './board.css'

export type Layout = 'desktop' | 'portrait' | 'landscape'

function currentLayout(): Layout {
  if (window.innerWidth <= 520 || (window.innerWidth <= 900 && window.innerHeight >= window.innerWidth)) {
    return 'portrait'
  }
  if (window.innerHeight <= 600 && window.innerWidth <= 1100) return 'landscape'
  return 'desktop'
}

export default function Board({ account, onSignedOut }: { account: Account; onSignedOut: () => void }) {
  const [board] = useState(() => createBoard(account.id, onSignedOut))
  const { pins, phase, error } = useStore(board.store)
  const [layout, setLayout] = useState(currentLayout)
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => board.start(), [board])
  useEffect(() => {
    function resize() {
      const next = currentLayout()
      setLayout(next)
      if (next !== 'portrait') setExpanded(false)
      if (next !== 'desktop') setHover(null)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setExpanded(false)
        setSelected(null)
        setHover(null)
      }
    }
    window.addEventListener('resize', resize)
    // The viewport can rotate between the first render and listener registration.
    resize()
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', escape)
    }
  }, [])

  async function logout() {
    setLeaving(true)
    try {
      await api.logout()
      board.expire()
    } catch (cause) {
      board.store.setState({ error: messageOf(cause) })
      setLeaving(false)
    }
  }

  const choose = (pin: Row | null) => {
    setHover(null)
    setSelected(pin?.key ?? null)
    setExpanded(false)
  }
  const active = pins.find(pin => pin.key === (hover ?? selected))
  const ready = phase === 'ready' && !leaving
  const portrait = layout === 'portrait'

  return (
    <div className="board flex h-dvh min-h-0 flex-col overflow-hidden" data-layout={layout} style={portrait ? sheetMotion : undefined}
      data-populated={pins.length > 0} data-expanded={expanded}>
      <header className="app-header relative z-30 flex shrink-0 items-center justify-center bg-white">
        <h1 className="flex items-center gap-[var(--brand-gap)] leading-[1.4] font-medium">
          <Icon name="map" size={layout === 'desktop' ? 24 : 20} />Map Pinboard
        </h1>
        <button onClick={logout} className="logout grid size-10 place-items-center rounded-full text-neutral-500
          transition-colors hover:bg-slate-100 hover:text-neutral-900" disabled={leaving}
          aria-label="Log out" title={'Log out of ' + account.email}>
          <Icon name="logout" size={19} />
        </button>
      </header>

      <main className="relative min-h-0 flex-1">
        <PinMap {...{ layout, pins, active, selected, ready, board, choose, expanded }} preview={setHover} />
        {portrait && expanded && (
          <button aria-label="Collapse pin list" className="absolute inset-0 z-10 bg-black/35"
            onClick={() => setExpanded(false)} />
        )}
        <PinList {...{ layout, pins, ready, phase, board, choose, expanded, setExpanded }}
          activeKey={active?.key} selectedKey={selected} preview={setHover} />
        {error && (
          <div className="notice absolute z-40 flex items-center gap-3 rounded-lg bg-neutral-900 px-4 py-3
            text-sm leading-5 text-white shadow-lg" role="alert">
            <span>{phase === 'failed' && pins.length ? 'Showing saved pins. ' : ''}{error}</span>
            {phase === 'failed' ? (
              <button className="font-semibold underline" onClick={board.load}>Retry</button>
            ) : (
              <button aria-label="Dismiss" onClick={board.dismiss}><Icon name="close" size={18} /></button>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
