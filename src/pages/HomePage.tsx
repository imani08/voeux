import { ArrowRight, Users } from 'lucide-react'
import { Envelope } from '../components/Envelope'
import { Layout } from '../components/Layout'
import type { DrawStatus } from '../types'

export function HomePage({ status, onStart, onFinal }: { status: DrawStatus; onStart: () => void; onFinal: () => void }) {
  return <Layout><section className="w-full text-center"><p className="mb-4 text-xs font-bold uppercase tracking-[.25em] text-gold">Fin d’année 2026 · Nouvel an 2027</p><h1 className="font-display text-5xl font-semibold leading-[.9] sm:text-6xl">Nos vœux,<br />notre famille.</h1><p className="mx-auto mt-5 max-w-xs text-base leading-7 text-ink/65">Une personne, un vœu, un peu de magie.</p><div className="my-12"><Envelope /></div><button onClick={onStart} className="btn-primary" type="button">Découvrir mon tirage <ArrowRight size={18} /></button><div className="mt-6 flex items-center justify-center gap-2 text-sm text-ink/55"><Users size={16} /><span>{status.participant_count} participant{status.participant_count > 1 ? 's' : ''} · {status.revealed_count} tirage{status.revealed_count > 1 ? 's' : ''} découvert{status.revealed_count > 1 ? 's' : ''}</span></div>{status.is_complete && <button className="mt-5 text-sm font-semibold underline underline-offset-4" onClick={onFinal} type="button">Voir le tableau final</button>}</section></Layout>
}
