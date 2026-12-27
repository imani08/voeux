import { Compass } from 'lucide-react'
import { Layout } from '../components/Layout'
export function NotFoundPage({ onHome }: { onHome: () => void }) { return <Layout><section className="w-full text-center"><Compass className="mx-auto text-gold" size={34} /><h1 className="mt-6 font-display text-5xl font-semibold">Cette page s’est égarée.</h1><p className="mt-4 text-sm text-ink/60">Revenons vers les vœux de la famille.</p><button onClick={onHome} className="btn-primary mt-8" type="button">Retour à l’accueil</button></section></Layout> }
