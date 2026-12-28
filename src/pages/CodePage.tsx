import { ArrowLeft, LockKeyhole, ShieldCheck } from 'lucide-react'
import { FormEvent, useState } from 'react'
import { ErrorNotice } from '../components/ErrorNotice'
import { Layout } from '../components/Layout'
import type { PublicParticipant } from '../types'

type Props = {
  participant: PublicParticipant
  onBack: () => void
  onActivate: (enrollmentCode: string, newAccessCode: string) => Promise<void>
  onSubmit: (code: string) => Promise<void>
}

export function CodePage({ participant, onBack, onActivate, onSubmit }: Props) {
  const [mode, setMode] = useState<'activate' | 'login'>(
    participant.is_activated ? 'login' : 'activate'
  )
  const [enrollmentCode, setEnrollmentCode] = useState('')
  const [code, setCode] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  async function activate(event: FormEvent) {
    event.preventDefault()
    if (!/^[0-9]{4,12}$/.test(code)) {
      setError('Ton code privé doit contenir entre 4 et 12 chiffres.')
      return
    }
    if (code !== confirmation) {
      setError('Les deux codes privés ne correspondent pas.')
      return
    }

    setPending(true)
    setError(null)
    try {
      await onActivate(enrollmentCode.trim(), code)
      setSuccess(true)
      setMode('login')
      setEnrollmentCode('')
      setCode('')
      setConfirmation('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Activation impossible. Vérifie ton autorisation.')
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
              Accès activé. Tu peux maintenant utiliser ton code privé.
            </p>
          )}

          {mode === 'activate' ? (
            <>
              <p className="mt-3 text-sm leading-6 text-ink/60">
                Utilise le code d’autorisation reçu de l’administrateur pour créer ton propre code privé.
              </p>
              <form className="mt-7 space-y-4" onSubmit={activate}>
                <label className="block text-sm font-medium" htmlFor="enrollment-code">Code d’autorisation</label>
                <input
                  id="enrollment-code"
                  value={enrollmentCode}
                  onChange={(event) => setEnrollmentCode(event.target.value)}
                  autoComplete="off"
                  className="w-full rounded-xl border border-ink/15 bg-cream px-4 py-3"
                  placeholder="Code reçu de l’administrateur"
                  disabled={pending}
                  required
                />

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

                <label className="block text-sm font-medium" htmlFor="confirm-access-code">Confirmer ton code privé</label>
                <input
                  id="confirm-access-code"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value.replace(/\D/g, '').slice(0, 12))}
                  inputMode="numeric"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-ink/15 bg-cream px-4 py-3 tracking-widest"
                  placeholder="Répète ton code"
                  disabled={pending}
                  required
                />

                <button className="btn-primary" disabled={pending} type="submit">
                  {pending ? 'Activation…' : 'Activer mon accès'}
                </button>
              </form>
              <button
                type="button"
                className="mt-5 text-sm underline text-ink/60"
                onClick={() => { setMode('login'); setError(null); setCode(''); setConfirmation('') }}
              >
                J’ai déjà créé mon code privé
              </button>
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
              {!participant.is_activated && (
                <button
                  type="button"
                  className="mt-5 text-sm underline text-ink/60"
                  onClick={() => { setMode('activate'); setError(null); setCode('') }}
                >
                  Activer mon accès
                </button>
              )}
            </>
          )}

          {error && <div className="mt-4"><ErrorNotice>{error}</ErrorNotice></div>}
        </div>
      </section>
    </Layout>
  )
}
