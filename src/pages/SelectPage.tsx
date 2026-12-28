import { ArrowLeft, Check, ChevronRight } from 'lucide-react'
import { Layout } from '../components/Layout'
import type { PublicParticipant } from '../types'

export function SelectPage({ participants, onChoose, onBack }: {
  participants: PublicParticipant[]
  onChoose: (person: PublicParticipant) => void
  onBack: () => void
}) {
  return (
    <Layout>
      <section className="w-full">
        <button onClick={onBack} type="button" className="mb-8 inline-flex items-center gap-2 text-sm text-ink/55 hover:text-ink">
          <ArrowLeft size={16} /> Retour
        </button>
        <p className="text-xs font-bold uppercase tracking-[.25em] text-gold">Le tirage vous attend</p>
        <h1 className="mt-3 font-display text-5xl font-semibold">Qui es-tu ?</h1>
        <p className="mt-3 text-sm leading-6 text-ink/60">
          Choisis ton prénom. Lors de ta première visite, tu activeras ton accès avec le code reçu de l’administrateur, puis tu créeras ton code privé.
        </p>

        <div className="mt-8 space-y-3">
          {participants.map((person) => (
            <button
              key={person.id}
              onClick={() => onChoose(person)}
              type="button"
              className="group flex w-full items-center gap-4 rounded-xl border border-ink/10 bg-white/55 p-4 text-left transition hover:border-gold/60 hover:bg-white"
            >
              <span className="grid size-10 place-items-center rounded-full bg-blush font-display text-xl text-gold">
                {person.display_name.slice(0, 1).toUpperCase()}
              </span>
              <span className="flex-1 font-semibold">
                {person.display_name}
                {person.has_drawn && (
                  <small className="ml-2 font-normal text-moss">
                    déjà découvert <Check className="inline" size={13} />
                  </small>
                )}
              </span>
              <ChevronRight className="text-ink/30 transition group-hover:translate-x-1" size={18} />
            </button>
          ))}
        </div>
      </section>
    </Layout>
  )
}
