import { StrictMode, Suspense, lazy } from 'react'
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
import { useSession } from './useSession'

const Board = lazy(() => import('./Board'))

function Loading({ slow = false }: { slow?: boolean }) {
  return <main className="grid min-h-dvh place-items-center bg-white">
    <div role="status" aria-atomic="true" className="flex max-w-sm flex-col items-center gap-3 px-6 text-center text-sm font-medium text-muted">
      <Spinner />
      {slow ? <div>
        <p className="text-base text-neutral-800">Connecting to Map Pinboard…</p>
        <p className="mt-1 font-normal text-balance">The server may be waking up. We’ll keep trying automatically for about a minute.</p>
      </div> : 'Just a moment...'}
    </div>
  </main>
}

function App() {
  const { account, checking, slow, error, retry, changeSession } = useSession()
  if (account === null) return <Login onSuccess={changeSession} />
  return <>
    {account && <div className="session-board" inert={checking || !!error}>
      <Suspense fallback={<Loading />}>
        <Board key={account.id} account={account} onSignedOut={changeSession} />
      </Suspense>
    </div>}
    {checking && <Loading slow={slow} />}
    {error && <main className="grid min-h-dvh place-items-center p-6">
      <div role="alert" className="max-w-sm text-center text-balance">
        <p>{error}</p>
        <button className="mt-3 font-medium text-primary" onClick={retry}>Retry</button>
      </div>
    </main>}
  </>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><MotionConfig reducedMotion="user"><App /></MotionConfig></StrictMode>,
)
