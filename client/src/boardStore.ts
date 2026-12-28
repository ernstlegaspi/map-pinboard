import { createStore } from 'zustand/vanilla'
import type { Coordinates, Pin } from '../../shared/models'
import { api, ApiError, messageOf } from './api'
import { readCache, takeLookups, writeCache, writeLookups } from './cache'

export type Row = Pin & { key: string; status?: 'saving' | 'locating' }
type State = {
  pins: Row[]
  phase: 'loading' | 'ready' | 'failed'
  error: string
}

const row = (pin: Pin): Row => ({ ...pin, key: pin.id })
const revision = (pin: Pin) => pin.id + ':' + pin.updatedAt

export function createBoard(userId: string, signedOut: () => void) {
  const cached = readCache(userId)
  const store = createStore<State>(() => ({ pins: cached.map(row), phase: 'loading', error: '' }))
  const { getState, setState } = store
  const confirmed = new Map<string, Pin>()
  let generation = 0
  let temporaryId = 0
  let active = false

  function expire() {
    active = false
    writeCache(userId, null)
    writeLookups(userId, [])
    signedOut()
  }

  function fail(cause: unknown) {
    if (!active) return
    if (cause instanceof ApiError && cause.status === 401) return expire()
    setState({ error: messageOf(cause) })
  }

  function persist() {
    if (active) writeCache(userId, [...confirmed.values()])
  }

  // Snapshot before browser cancellation can turn an unfinished request into a failure.
  function rememberLookups() {
    const { pins, phase } = getState()
    if (active && phase === 'ready') {
      writeLookups(userId, pins.filter(pin => pin.status === 'locating').map(revision))
    }
  }

  async function load() {
    const attempt = ++generation
    setState({ phase: 'loading', error: '' })
    try {
      const { pins } = await api.list()
      if (!active || attempt !== generation) return
      confirmed.clear()
      pins.forEach(pin => confirmed.set(pin.id, pin))
      persist()
      const rows = pins.map(row)
      setState({ pins: rows, phase: 'ready' })
      const interrupted = takeLookups(userId)
      for (const pin of rows) {
        if (!pin.address && interrupted.has(revision(pin))) void resolveAddress(pin)
      }
    } catch (cause) {
      if (active && attempt === generation) {
        setState({ phase: 'failed' })
        fail(cause)
      }
    }
  }

  // Row identity also serves as a request token. A stale promise cannot resurrect a
  // removed pin or replace a newer location, even when two lookups finish out of order.
  function replace(previous: Row, next?: Row) {
    setState(state => ({ pins: next
      ? state.pins.map(item => item === previous ? next : item)
      : state.pins.filter(item => item !== previous) }))
  }

  async function resolveAddress(current: Row) {
    if (!active || !getState().pins.includes(current) || current.status) return
    const pending: Row = { ...current, status: 'locating' }
    replace(current, pending)
    try {
      const { pin } = await api.resolve(current.id)
      if (!active || !getState().pins.includes(pending)) return
      confirmed.set(pin.id, pin)
      persist()
      replace(pending, { ...pin, key: pending.key })
    } catch (cause) {
      if (!active || !getState().pins.includes(pending)) return
      replace(pending, current)
      if (cause instanceof ApiError && cause.status === 401) expire()
    }
  }

  async function save(point: Coordinates, previous?: Row) {
    if (getState().phase !== 'ready' || previous?.status === 'saving') return
    const id = previous?.id ?? 'new-' + ++temporaryId
    const pending: Row = {
      id, key: previous?.key ?? id, ...point, address: null,
      createdAt: previous?.createdAt ?? '', updatedAt: '', status: 'saving',
    }
    if (previous) replace(previous, pending)
    else setState(state => ({ pins: [...state.pins, pending] }))
    try {
      const { pin } = await (previous ? api.move(id, point) : api.add(point))
      if (!active) return
      confirmed.set(pin.id, pin)
      persist()
      const saved = { ...pin, key: pending.key }
      replace(pending, saved)
      void resolveAddress(saved)
    } catch (cause) {
      replace(pending, previous && { ...previous, status: undefined })
      fail(cause)
    }
  }

  async function remove(current: Row) {
    if (getState().phase !== 'ready' || current.status === 'saving') return
    const index = getState().pins.indexOf(current)
    if (index < 0) return
    replace(current)
    try {
      await api.remove(current.id)
      confirmed.delete(current.id)
      persist()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        confirmed.delete(current.id)
        persist()
        return
      }
      const pins = getState().pins.slice()
      pins.splice(index, 0, { ...current, status: undefined })
      setState({ pins })
      fail(cause)
    }
  }

  return {
    store, load, save, remove, resolveAddress, expire,
    start() {
      active = true
      window.addEventListener('pagehide', rememberLookups)
      void load()
      return () => {
        active = false
        window.removeEventListener('pagehide', rememberLookups)
      }
    },
    dismiss: () => setState({ error: '' }),
  }
}

export type BoardActions = ReturnType<typeof createBoard>
