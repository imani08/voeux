import { useCallback, useEffect, useState } from 'react'
import { ErrorNotice } from './components/ErrorNotice'
import { Loading } from './components/Loading'
import { useDrawData } from './hooks/useDrawData'
import { isSupabaseConfigured } from './lib/supabase'
import { HomePage } from './pages/HomePage'
import { SelectPage } from './pages/SelectPage'
import { CodePage } from './pages/CodePage'
import { RevealPage } from './pages/RevealPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { AdminPage } from './pages/AdminPage'
import { drawService } from './services/draw-service'
import type { DrawResult, PublicParticipant } from './types'

type Route = 'home' | 'choose' | 'code' | 'reveal' | 'admin' | 'not-found'

function routeFromLocation(): Route {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  if (location.pathname === `${base}/admin`) return 'admin'

  const part = location.hash.replace(/^#\/?/, '')
  return part === ''
    ? 'home'
    : (['choose', 'code', 'reveal', 'admin'].includes(part) ? part as Route : 'not-found')
}

export function App() {
  const { status, participants, error, loading, reload } = useDrawData()
  const [route, setRoute] = useState<Route>(routeFromLocation)
  const [chosen, setChosen] = useState<PublicParticipant | null>(null)
  const [result, setResult] = useState<DrawResult | null>(null)

  useEffect(() => {
    const listener = () => setRoute(routeFromLocation())
    addEventListener('hashchange', listener)
    addEventListener('popstate', listener)

    return () => {
      removeEventListener('hashchange', listener)
      removeEventListener('popstate', listener)
    }
  }, [])

  const navigate = useCallback((next: Route) => {
    const base = import.meta.env.BASE_URL

    if (next === 'admin') {
      history.pushState({}, '', `${base}admin`)
    } else {
      history.pushState({}, '', base)
      location.hash = next === 'home' ? '' : `/${next}`
    }

    setRoute(next)
  }, [])

  const choose = useCallback((person: PublicParticipant) => {
    setChosen(person)
    navigate('code')
  }, [navigate])

  const activate = useCallback(async (enrollmentCode: string, newAccessCode: string) => {
    if (!chosen) {
      navigate('choose')
      return
    }

    await drawService.setupCode(chosen.id, enrollmentCode, newAccessCode)
    await reload()
    setChosen((current) => current ? { ...current, is_activated: true } : current)
  }, [chosen, reload, navigate])

  const claim = useCallback(async (code: string) => {
    if (!chosen) {
      navigate('choose')
      return
    }

    const next = await drawService.claim(chosen.id, code)
    setResult(next)
    await reload()
    navigate('reveal')
  }, [chosen, reload, navigate])

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen bg-cream p-6 text-ink">
        <div className="mx-auto mt-24 max-w-md">
          <p className="font-display text-4xl font-semibold">Presque prêt.</p>
          <p className="mt-4 text-sm leading-6 text-ink/65">
            Copiez <code className="rounded bg-blush px-1">.env.example</code> vers{' '}
            <code className="rounded bg-blush px-1">.env.local</code>, renseignez les identifiants
            publics Supabase, puis relancez l’application.
          </p>
        </div>
      </div>
    )
  }

  if (loading && !status) {
    return <div className="grid min-h-screen place-items-center bg-cream"><Loading /></div>
  }

  if (error || !status) {
    return (
      <div className="mx-auto grid min-h-screen max-w-md place-items-center bg-cream p-6">
        <div className="w-full">
          <ErrorNotice>{error ?? 'Le service de tirage est indisponible.'}</ErrorNotice>
          <button className="btn-primary mt-4" type="button" onClick={() => void reload()}>
            Réessayer
          </button>
        </div>
      </div>
    )
  }

  if (route === 'choose') {
    return <SelectPage participants={participants} onChoose={choose} onBack={() => navigate('home')} />
  }

  if (route === 'code') {
    return chosen
      ? <CodePage
          participant={chosen}
          onBack={() => navigate('choose')}
          onActivate={activate}
          onSubmit={claim}
        />
      : <SelectPage participants={participants} onChoose={choose} onBack={() => navigate('home')} />
  }

  if (route === 'reveal') {
    return result
      ? <RevealPage result={result} onDone={() => {
          setResult(null)
          setChosen(null)
          navigate('home')
        }} />
      : <HomePage status={status} onStart={() => navigate('choose')} />
  }

  if (route === 'admin') {
    return <AdminPage onHome={() => navigate('home')} />
  }

  if (route === 'not-found') {
    return <NotFoundPage onHome={() => navigate('home')} />
  }

  return <HomePage status={status} onStart={() => navigate('choose')} />
}
