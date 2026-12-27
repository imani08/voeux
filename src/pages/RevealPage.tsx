import { motion } from 'framer-motion'
import { Heart, Sparkles } from 'lucide-react'
import { Layout } from '../components/Layout'
import type { DrawResult } from '../types'

export function RevealPage({ result, onDone }: { result: DrawResult; onDone: () => void }) { return <Layout><section className="w-full text-center"><motion.div initial={{ scale: .7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', bounce: .35 }}><Sparkles className="mx-auto text-gold" size={30} /><p className="mt-8 text-sm text-ink/60">Cette année, tu as une mission spéciale…</p><p className="mt-7 text-xs font-bold uppercase tracking-[.25em] text-gold">Tu offres tes vœux à</p><h1 className="mt-3 font-display text-6xl font-semibold leading-none text-ink">{result.recipient_name}</h1><div className="mx-auto mt-9 max-w-sm border-t border-ink/10 pt-6 text-sm leading-6 text-ink/60"><Heart className="mx-auto mb-3 text-gold" size={18} />Prépare-lui un vœu sincère et rempli de bonheur.</div><button onClick={onDone} className="btn-primary mt-10" type="button">J’ai découvert mon tirage</button></motion.div></section></Layout> }
