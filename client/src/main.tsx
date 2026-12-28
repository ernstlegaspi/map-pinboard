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

function Loading() {
  return <main className="grid min-h-dvh place-items-center bg-white">
    <p role="status" className="flex flex-col items-center gap-3 text-sm font-medium text-muted">
      <Spinner />Just a moment...
    </p>
  </main>
}

function App() {
  const { account, checking, error, retry, changeSession } = useSession()
  if (account === null) return <Login onSuccess={changeSession} />
  return <>
    {account && <div className="session-board" inert={checking || !!error}>
      <Suspense fallback={<Loading />}>
        <Board key={account.id} account={account} onSignedOut={changeSession} />
      </Suspense>
    </div>}
    {checking && <Loading />}
    {error && <main className="grid min-h-dvh place-items-center p-6">
      <div role="alert" className="text-center">
        <p>{error}</p>
        <button className="mt-3 font-medium text-primary" onClick={retry}>Retry</button>
      </div>
    </main>}
  </>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><MotionConfig reducedMotion="user"><App /></MotionConfig></StrictMode>,
)
