import { ArrowLeft, LockKeyhole, ShieldCheck } from 'lucide-react'
import { FormEvent, useState } from 'react'
import { ErrorNotice } from '../components/ErrorNotice'
import { Layout } from '../components/Layout'
import type { PublicParticipant } from '../types'

type Props = {
  participant: PublicParticipant
  onBack: () => void
  onActivate: (newAccessCode: string) => Promise<void>
  onSubmit: (code: string) => Promise<void>
}

export function CodePage({ participant, onBack, onActivate, onSubmit }: Props) {
  const [mode, setMode] = useState<'activate' | 'login'>(
    participant.is_activated ? 'login' : 'activate'
  )
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  async function activate(event: FormEvent) {
    event.preventDefault()
    if (!/^[0-9]{4,12}$/.test(code)) {
      setError('Ton code privé doit contenir entre 4 et 12 chiffres.')
      return
    }

    setPending(true)
    setError(null)
    try {
      await onActivate(code)
      setSuccess(true)
      setMode('login')
      setCode('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Création du code impossible.')
    } finally {
      setPending(false)
    }
  }

  async function login(event: FormEvent) {
    event.preventDefault()
    if (!/^[0-9]{4,12}$/.test(code)) {
      setError('Entre ton code privé de 4 à 12 chiffres.')
      return
    }

    setPending(true)
    setError(null)
    try {
      await onSubmit(code)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Code invalide ou réseau indisponible.')
    } finally {
      setPending(false)
    }
  }

  return (
    <Layout>
      <section className="w-full">
        <button onClick={onBack} type="button" className="mb-8 inline-flex items-center gap-2 text-sm text-ink/55">
          <ArrowLeft size={16} /> Choisir une autre personne
        </button>

        <div className="card">
          <LockKeyhole className="text-gold" size={24} />
          <p className="mt-6 text-xs font-bold uppercase tracking-[.2em] text-gold">
            Bonjour {participant.display_name}
          </p>
          <h1 className="mt-2 font-display text-4xl font-semibold">Ton accès privé</h1>

          {success && (
            <p className="mt-4 rounded-xl bg-blush/70 p-3 text-sm text-ink">
              <ShieldCheck className="mr-2 inline text-moss" size={18} />
              Ton code privé est créé. Utilise-le désormais pour te connecter.
            </p>
          )}

          {mode === 'activate' ? (
            <>
              <p className="mt-3 text-sm leading-6 text-ink/60">
                Première visite ? Crée ton code privé personnel de 4 à 12 chiffres. Garde-le secret.
              </p>
              <form className="mt-7 space-y-4" onSubmit={activate}>
                <label className="block text-sm font-medium" htmlFor="new-access-code">Créer ton code privé</label>
                <input
                  id="new-access-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 12))}
                  inputMode="numeric"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-ink/15 bg-cream px-4 py-3 tracking-widest"
                  placeholder="4 à 12 chiffres"
                  disabled={pending}
                  required
                />
                <button className="btn-primary" disabled={pending} type="submit">
                  {pending ? 'Création…' : 'Créer mon code privé'}
                </button>
              </form>
            </>
          ) : (
            <>
              <p className="mt-3 text-sm leading-6 text-ink/60">
                Entre ton code privé personnel pour découvrir ton destinataire.
              </p>
              <form className="mt-7 space-y-4" onSubmit={login}>
                <label className="sr-only" htmlFor="access-code">Code privé</label>
                <input
                  id="access-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 12))}
                  inputMode="numeric"
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-ink/15 bg-cream px-4 py-3 tracking-widest"
                  placeholder="4 à 12 chiffres"
                  disabled={pending}
                  required
                />
                <button className="btn-primary" disabled={pending} type="submit">
                  {pending ? 'Vérification…' : 'Révéler mon tirage'}
                </button>
              </form>
            </>
          )}

          {error && <div className="mt-4"><ErrorNotice>{error}</ErrorNotice></div>}
        </div>
      </section>
    </Layout>
  )
}
