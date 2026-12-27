import { useCallback, useEffect, useState } from 'react'
import { drawService } from '../services/draw-service'
import type { DrawStatus, PublicParticipant } from '../types'

export function useDrawData() {
  const [status, setStatus] = useState<DrawStatus | null>(null)
  const [participants, setParticipants] = useState<PublicParticipant[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const reload = useCallback(async () => {
    setLoading(true); setError(null)
    try { const [nextStatus, nextParticipants] = await Promise.all([drawService.status(), drawService.participants()]); setStatus(nextStatus); setParticipants(nextParticipants) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Impossible de joindre le service.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { status, participants, error, loading, reload }
}
