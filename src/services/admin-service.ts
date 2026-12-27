import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { AdminDashboard, AdminParticipant, FinalAssignment } from '../types'

export type AdminSession = { token: string; expiresAt: string }
type GatewayResponse<T> = { data?: T; error?: string }

function client() {
  if (!supabase || !isSupabaseConfigured) throw new Error('Supabase nâ€™est pas encore configurÃ©.')
  return supabase
}

async function gateway<T>(action: string, payload: Record<string, unknown> = {}, session?: AdminSession): Promise<T> {
  const { data, error } = await client().functions.invoke<GatewayResponse<T>>('admin-gateway', {
    body: { action, ...payload },
    headers: session ? { 'x-admin-session': session.token } : {},
  })
  if (error) throw new Error(error.message)
  if (!data || data.error) throw new Error(data?.error ?? 'RÃ©ponse administrateur invalide.')
  return (
    Object.prototype.hasOwnProperty.call(data, 'data')
      ? data.data
      : data
  ) as unknown as T
}

export const adminService = {
  login: async (password: string): Promise<AdminSession> => {
    const result = await gateway<{ sessionToken: string; expiresAt: string }>('login', { password })
    return { token: result.sessionToken, expiresAt: result.expiresAt }
  },
  logout: (session: AdminSession) => gateway<boolean>('logout', {}, session),
  dashboard: (session: AdminSession) => gateway<AdminDashboard>('dashboard', {}, session),
  participants: (session: AdminSession, query = '') => gateway<AdminParticipant[]>('participants', { query }, session),
  addParticipant: (session: AdminSession, name: string, code: string) => gateway<string>('addParticipant', { name, code }, session),
  updateParticipant: (session: AdminSession, id: string, name: string, code?: string) => gateway<boolean>('updateParticipant', { id, name, code }, session),
  deleteParticipant: (session: AdminSession, id: string) => gateway<boolean>('deleteParticipant', { id }, session),
  prepareDraw: (session: AdminSession) => gateway<{ participant_count: number }>('prepareDraw', {}, session),
  launchDraw: (session: AdminSession) => gateway<{ started_at: string }>('launchDraw', {}, session),
  finalAssignments: (session: AdminSession) => gateway<FinalAssignment[]>('finalAssignments', {}, session),
  resetDraw: (session: AdminSession, confirmation: string) => gateway<boolean>('resetDraw', { confirmation }, session),
}

