import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { DrawResult, DrawStatus, PublicParticipant } from '../types'

function client() {
  if (!supabase || !isSupabaseConfigured) {
    throw new Error('Supabase n’est pas encore configuré. Ajoutez les variables VITE_SUPABASE_* dans .env.local.')
  }
  return supabase
}

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}

export const drawService = {
  status: () => rpc<DrawStatus>('public_draw_status'),
  participants: () => rpc<PublicParticipant[]>('public_participants'),
  setupCode: (participantId: string, enrollmentCode: string, newAccessCode: string) =>
    rpc<boolean>('setup_participant_code', {
      p_participant_id: participantId,
      p_enrollment_code: enrollmentCode,
      p_new_access_code: newAccessCode,
    }),
  claim: (participantId: string, code: string) =>
    rpc<DrawResult>('claim_draw', {
      p_participant_id: participantId,
      p_access_code: code,
    }),
}
