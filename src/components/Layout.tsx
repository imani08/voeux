import type { ReactNode } from 'react'
import { Brand } from './Brand'

export function Layout({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-cream px-5 py-7 text-ink sm:px-8">
      <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-lg flex-col">
        <header>
          <Brand />
        </header>

        <div className="flex flex-1 items-center py-10">
          {children}
        </div>

        <footer className="space-y-2 text-center text-xs">
          <p className="text-ink/45">
            En famille, avec un peu de magie.
          </p>
          <p className="font-medium tracking-wide text-ink/60">
            Made with <span className="text-gold">♥</span> by Imani
          </p>
        </footer>
      </div>
    </main>
  )
}
