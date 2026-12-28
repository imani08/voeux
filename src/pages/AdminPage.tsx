import { FormEvent, useState } from 'react'
import { CheckCircle2, Copy, KeyRound, LogOut, Pencil, Play, Plus, RefreshCw, RotateCcw, Search, Trash2, Users } from 'lucide-react'
import { ErrorNotice } from '../components/ErrorNotice'
import { Layout } from '../components/Layout'
import { cleanParticipantName } from '../lib/admin-validation'
import { adminService, type AdminSession } from '../services/admin-service'
import type { AdminDashboard, AdminParticipant } from '../types'

type Props = { onHome: () => void }
type IssuedCode = { name: string; code: string }

const stateLabel: Record<AdminDashboard['state'], string> = {
  ready: 'En préparation',
  in_progress: 'En cours',
  complete: 'Terminé',
}
const date = (value: string | null) =>
  value ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'

export function AdminPage({ onHome }: Props) {
  const [password, setPassword] = useState('')
  const [session, setSession] = useState<AdminSession | null>(null)
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null)
  const [people, setPeople] = useState<AdminParticipant[]>([])
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [issuedCode, setIssuedCode] = useState<IssuedCode | null>(null)
  const [prepared, setPrepared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  function requireSession() {
    if (!session) throw new Error('Session administrateur expirée.')
    return session
  }

  async function refresh(nextQuery = query, activeSession = requireSession()) {
    const [nextDashboard, nextPeople] = await Promise.all([
      adminService.dashboard(activeSession),
      adminService.participants(activeSession, nextQuery),
    ])
    setDashboard(nextDashboard)
    setPeople(nextPeople)
  }

  async function unlock(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const nextSession = await adminService.login(password)
      setPassword('')
      setSession(nextSession)
      await refresh('', nextSession)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Accès impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function search(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await refresh(query)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Recherche impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    const nextName = cleanParticipantName(name)
    if (!nextName) {
      setError('Le prénom est obligatoire.')
      return
    }

    setBusy(true)
    setError(null)
    setIssuedCode(null)
    try {
      const result = await adminService.addParticipant(requireSession(), nextName)
      setName('')
      setIssuedCode({ name: nextName, code: result.enrollmentCode })
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ajout impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function issueCode(person: AdminParticipant) {
    const message = person.is_activated
      ? `Réémettre un code pour ${person.display_name} ? Son code privé actuel sera invalidé immédiatement.`
      : `Générer un code d’autorisation pour ${person.display_name} ?`
    if (!confirm(message)) return

    setBusy(true)
    setError(null)
    setIssuedCode(null)
    try {
      const result = await adminService.issueEnrollmentCode(requireSession(), person.id)
      setIssuedCode({ name: person.display_name, code: result.enrollmentCode })
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Génération impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function copyCode() {
    if (!issuedCode) return
    try {
      await navigator.clipboard.writeText(issuedCode.code)
      setCopied(true)
    } catch {
      setError('Copie impossible. Sélectionne le code et copie-le manuellement.')
    }
  }

  async function rename(person: AdminParticipant) {
    const nextName = prompt('Nouveau prénom', person.display_name)
    if (nextName === null) return
    const cleaned = cleanParticipantName(nextName)
    if (!cleaned) {
      setError('Le prénom est obligatoire.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      await adminService.updateParticipant(requireSession(), person.id, cleaned)
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Modification impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(person: AdminParticipant) {
    if (!confirm(`Supprimer ${person.display_name} ? Cette action ne peut être effectuée qu’avant le lancement.`)) return
    setBusy(true)
    setError(null)
    try {
      await adminService.deleteParticipant(requireSession(), person.id)
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Suppression impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function prepare() {
    setBusy(true)
    setError(null)
    try {
      await adminService.prepareDraw(requireSession())
      setPrepared(true)
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Préparation impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function launch() {
    if (!confirm('Lancer le tirage ? La liste des participants sera verrouillée.')) return
    setBusy(true)
    setError(null)
    try {
      await adminService.launchDraw(requireSession())
      setPrepared(false)
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Lancement impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function reset() {
    if (!confirm('Réinitialiser le tirage ? Toutes les attributions seront supprimées, mais les participants seront conservés.')) return
    setBusy(true)
    setError(null)
    try {
      await adminService.resetDraw(requireSession())
      setPrepared(false)
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Réinitialisation impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    const activeSession = session
    setSession(null)
    setDashboard(null)
    setPeople([])
    setPrepared(false)
    setIssuedCode(null)
    if (activeSession) {
      try {
        await adminService.logout(activeSession)
      } catch {
        // La mémoire locale est effacée même si le réseau est indisponible.
      }
    }
  }

  if (!dashboard) {
    return (
      <Layout>
        <section className="card w-full">
          <KeyRound className="text-gold" size={25} />
          <p className="mt-5 text-xs font-bold uppercase tracking-[.2em] text-gold">Administration</p>
          <h1 className="mt-2 font-display text-4xl font-semibold">Le panneau familial</h1>
          <p className="mt-3 text-sm leading-6 text-ink/60">
            Saisissez votre mot de passe administrateur. Il est vérifié exclusivement par le serveur, puis effacé de cet appareil.
          </p>
          <form className="mt-7 space-y-3" onSubmit={unlock}>
            <label className="sr-only" htmlFor="admin-password">Mot de passe administrateur</label>
            <input id="admin-password" className="w-full rounded-xl border border-ink/15 bg-cream p-3" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Mot de passe administrateur" required />
            <button className="btn-primary" disabled={busy} type="submit">{busy ? 'Vérification…' : 'Ouvrir le tableau de bord'}</button>
            {error && <ErrorNotice>{error}</ErrorNotice>}
          </form>
          <button className="mt-5 text-sm underline" onClick={onHome} type="button">Retour au site</button>
        </section>
      </Layout>
    )
  }

  const locked = dashboard.state !== 'ready'
  const activatedCount = people.filter((person) => person.is_activated).length

  return (
    <Layout>
      <section className="w-full">
        <header className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.2em] text-gold">Administration</p>
            <h1 className="mt-2 font-display text-4xl font-semibold">Le tirage familial</h1>
            <p className="mt-2 text-sm text-ink/60">État : <b className="text-ink">{stateLabel[dashboard.state]}</b> · lancé le {date(dashboard.started_at)}</p>
          </div>
          <button aria-label="Se déconnecter" className="btn-secondary shrink-0" onClick={() => void logout()} type="button"><LogOut size={17} /></button>
        </header>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Participants" value={dashboard.participant_count} />
          <Stat label="Codes activés" value={activatedCount} />
          <Stat label="Découverts" value={dashboard.revealed_count} />
          <Stat label="Restants" value={dashboard.remaining_count} />
        </div>

        {!locked && (
          <>
            <form onSubmit={add} className="card mt-7 space-y-3">
              <div className="flex items-center gap-2">
                <Plus size={18} className="text-gold" />
                <h2 className="font-display text-2xl font-semibold">Ajouter un participant</h2>
              </div>
              <input className="w-full rounded-xl border border-ink/15 bg-cream p-3" value={name} onChange={(event) => setName(event.target.value)} placeholder="Prénom" maxLength={80} required />
              <p className="text-xs leading-5 text-ink/55">Un code d’autorisation unique sera généré. Le participant créera lui-même son code privé.</p>
              <button className="btn-primary" disabled={busy} type="submit"><Plus size={17} /> Ajouter et générer le code</button>
            </form>

            {issuedCode && (
              <section className="card mt-4 border border-gold/40">
                <p className="text-xs font-bold uppercase tracking-wider text-gold">Code d’autorisation — {issuedCode.name}</p>
                <p className="mt-2 text-xs leading-5 text-ink/60">Transmets ce code directement à la personne concernée. Il ne sera plus affiché après fermeture ou déconnexion de cette page.</p>
                <div className="mt-3 flex items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-cream p-3 text-sm">{issuedCode.code}</code>
                  <button className="btn-secondary shrink-0" type="button" onClick={() => void copyCode()}><Copy size={17} /> {copied ? 'Copié' : 'Copier'}</button>
                </div>
                <button className="mt-3 text-sm underline text-ink/60" type="button" onClick={() => { setIssuedCode(null); setCopied(false) }}>Masquer le code</button>
              </section>
            )}

            <section className="card mt-5">
              <h2 className="font-display text-2xl font-semibold">Contrôle du tirage</h2>
              <p className="mt-2 text-sm leading-6 text-ink/60">Chaque participant doit avoir activé son accès avant la préparation et le lancement.</p>
              {prepared && <div className="mt-4 rounded-xl bg-blush/60 p-4 text-sm"><CheckCircle2 className="mr-2 inline text-moss" size={17} />{dashboard.participant_count} participants prêts. Le tirage n’est pas encore lancé.</div>}
              <p className="mt-3 text-sm text-ink/60">{activatedCount} code(s) activé(s) sur {dashboard.participant_count} affiché(s) dans cette liste.</p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <button className="btn-secondary" disabled={busy} onClick={() => void prepare()} type="button">Préparer le tirage</button>
                <button className="btn-primary" disabled={busy || dashboard.participant_count < 2} onClick={() => void launch()} type="button"><Play size={16} /> Lancer le tirage</button>
              </div>
            </section>
          </>
        )}

        {locked && <p className="mt-7 rounded-xl bg-ink px-4 py-3 text-sm text-cream">La liste est verrouillée depuis le lancement. La progression reste visible sans révéler les destinataires.</p>}

        <section className="mt-7">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-3xl font-semibold">Participants</h2>
            <span className="text-sm text-ink/50">{people.length} affiché{people.length > 1 ? 's' : ''}</span>
          </div>
          <form onSubmit={search} className="mt-4 flex gap-2">
            <input className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-white/55 p-3" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher un prénom" />
            <button aria-label="Rechercher" className="btn-secondary" disabled={busy} type="submit"><Search size={18} /></button>
          </form>

          <div className="mt-3 space-y-2">
            {people.map((person) => (
              <div className="flex items-center gap-3 rounded-xl border border-ink/10 bg-white/55 p-4" key={person.id}>
                <span className="grid size-9 place-items-center rounded-full bg-blush font-display text-lg text-gold">{person.display_name[0]?.toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{person.display_name}</span>
                  <span className={`text-xs ${person.is_activated ? 'text-moss' : 'text-amber-700'}`}>
                    {person.is_activated ? 'Accès activé' : 'En attente d’activation'}
                  </span>
                </span>
                <span className="text-xs text-ink/50">{person.has_drawn ? 'découvert' : 'en attente'}</span>
                {!locked && (
                  <>
                    <button aria-label={`Générer un code pour ${person.display_name}`} title="Générer ou réémettre un code" className="text-ink/55" disabled={busy} onClick={() => void issueCode(person)} type="button"><RefreshCw size={16} /></button>
                    <button aria-label={`Modifier ${person.display_name}`} className="text-ink/55" disabled={busy} onClick={() => void rename(person)} type="button"><Pencil size={16} /></button>
                    <button aria-label={`Supprimer ${person.display_name}`} className="text-red-700" disabled={busy} onClick={() => void remove(person)} type="button"><Trash2 size={17} /></button>
                  </>
                )}
              </div>
            ))}
            {people.length === 0 && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-ink/50"><Users className="mx-auto mb-2" size={18} />Aucun participant ne correspond.</p>}
          </div>
        </section>

        <section className="card mt-7 border-red-200">
          <div className="flex items-center gap-2"><RotateCcw className="text-red-700" size={18} /><h2 className="font-display text-2xl font-semibold">Réinitialiser le tirage</h2></div>
          <p className="mt-2 text-sm leading-6 text-ink/60">Conserve les participants, mais supprime toutes les attributions et remet le tirage à zéro.</p>
          <button className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-red-300 px-4 py-2 text-sm font-semibold text-red-800 disabled:cursor-not-allowed disabled:opacity-40" disabled={busy} onClick={() => void reset()} type="button">Réinitialiser le tirage</button>
        </section>

        {error && <div className="mt-5"><ErrorNotice>{error}</ErrorNotice></div>}
        <button className="mt-7 text-sm underline" onClick={onHome} type="button">Retour au site</button>
      </section>
    </Layout>
  )
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl bg-blush/70 p-4"><p className="text-2xl font-semibold">{value}</p><p className="mt-1 text-xs text-ink/55">{label}</p></div>
}
