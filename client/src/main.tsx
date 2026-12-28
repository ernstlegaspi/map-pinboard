import { StrictMode, Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'framer-motion'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/roboto/latin-400.css'
import '@fontsource/roboto/latin-500.css'
import '@fontsource/roboto/latin-600.css'
import './styles.css'
import { Login } from './Login'
import { Spinner } from './Icons'
import { api, messageOf } from './api'
import type { Account } from '../../shared/models'

const Board = lazy(() => import('./Board'))
const sessionEvents = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('pinboard.session') : null

function Loading() {
  return <main className="grid min-h-dvh place-items-center bg-white">
    <p role="status" className="flex flex-col items-center gap-3 text-sm font-medium text-muted">
      <Spinner />Just a moment...
    </p>
  </main>
}

function App() {
  const [account, setAccount] = useState<Account | null>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // Tabs share a session cookie. Re-check the server without broadcasting account data.
    function refresh() {
      setAccount(undefined)
      setError('')
      setAttempt(n => n + 1)
    }
    sessionEvents?.addEventListener('message', refresh)
    return () => sessionEvents?.removeEventListener('message', refresh)
  }, [])

  useEffect(() => {
    let active = true
    api.me().then(({ user }) => {
      if (active) setAccount(user)
    }).catch(cause => {
      if (active) setError(messageOf(cause))
    })
    return () => { active = false }
  }, [attempt])

  const changeSession = useCallback((user: Account | null = null) => {
    setAccount(user)
    sessionEvents?.postMessage('changed')
  }, [])
  if (account === undefined) {
    if (!error) return <Loading />
    return <main className="grid min-h-dvh place-items-center p-6">
      <div role="alert" className="text-center">
        <p>{error}</p>
        <button className="mt-3 font-medium text-primary" onClick={() => {
          setError('')
          setAttempt(n => n + 1)
        }}>Retry</button>
      </div>
    </main>
  }
  if (!account) return <Login onSuccess={changeSession} />
  return <Suspense fallback={<Loading />}>
    <Board key={account.id} account={account} onSignedOut={changeSession} />
  </Suspense>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><MotionConfig reducedMotion="user"><App /></MotionConfig></StrictMode>,
)
