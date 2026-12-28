import { useCallback, useEffect, useRef, useState } from 'react'
import type { Account } from '../../shared/models'
import { api, ApiError, messageOf } from './api'
import { clearStalePins } from './cache'

const events = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('pinboard.session') : null

type Session = { account?: Account | null; checking?: boolean; error?: string }

export function useSession() {
  const [session, setSession] = useState<Session>({ checking: true })
  const pending = useRef<ReturnType<typeof api.me> | null>(null)

  const accept = useCallback((account: Account | null, announce = false) => {
    pending.current = null
    const removed = clearStalePins(account?.id)
    setSession({ account })
    // Also wake idle tabs when a fresh page discovers an expired session.
    if (announce || removed) events?.postMessage('changed')
  }, [])

  const check = useCallback(async (changed = false) => {
    // Focus and visibility often fire together. A session change always supersedes
    // an earlier request, whose answer may describe a previous sign-in.
    if (pending.current && !changed) return
    const request = api.me()
    pending.current = request
    setSession(current => ({ account: changed ? undefined : current.account, checking: true }))
    try {
      const { user } = await request
      if (pending.current === request) accept(user)
    } catch (cause) {
      if (pending.current !== request) return
      if (cause instanceof ApiError && cause.status === 401) return accept(null)
      pending.current = null
      setSession(current => ({ account: current.account, error: messageOf(cause) }))
    }
  }, [accept])

  useEffect(() => {
    const refresh = () => { void check(true) }
    events?.addEventListener('message', refresh)
    void check()
    return () => {
      pending.current = null
      events?.removeEventListener('message', refresh)
    }
  }, [check])

  useEffect(() => {
    // A suspended first load may still be awaiting /me. Leave the login form
    // alone when switching windows to retrieve credentials.
    if (session.account === null) return
    function resume() {
      if (!document.hidden) void check()
    }
    function visibilityChanged() {
      if (!document.hidden) return void check()
      // Conceal the board before the next foreground paint. A request started
      // before the tab went idle cannot verify the session on return.
      pending.current = null
      setSession(current => current.account ? { account: current.account, checking: true } : current)
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void check()
    }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('pageshow', restore)
    }
  }, [session.account, check])

  const changeSession = useCallback((user: Account | null = null) => accept(user, true), [accept])
  return { ...session, changeSession, retry: () => check() }
}
