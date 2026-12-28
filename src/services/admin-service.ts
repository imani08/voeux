import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { AdminDashboard, AdminParticipant } from '../types'

export type AdminSession = { token: string; expiresAt: string }
type GatewayResponse<T> = { data?: T; error?: string }
type EnrollmentResult = { id?: string; enrollmentCode: string }

function client() {
  if (!supabase || !isSupabaseConfigured) throw new Error('Supabase n’est pas encore configuré.')
  return supabase
}

async function gateway<T>(action: string, payload: Record<string, unknown> = {}, session?: AdminSession): Promise<T> {
  const { data, error } = await client().functions.invoke<GatewayResponse<T>>('admin-gateway', {
    body: { action, ...payload },
    headers: session ? { 'x-admin-session': session.token } : {},
  })
  if (error) throw new Error(error.message)
  if (!data || data.error) throw new Error(data?.error ?? 'Réponse administrateur invalide.')
  return (Object.prototype.hasOwnProperty.call(data, 'data') ? data.data : data) as unknown as T
}

export const adminService = {
  login: async (password: string): Promise<AdminSession> => {
    const result = await gateway<{ sessionToken: string; expiresAt: string }>('login', { password })
    return { token: result.sessionToken, expiresAt: result.expiresAt }
  },
  logout: (session: AdminSession) => gateway<boolean>('logout', {}, session),
  dashboard: (session: AdminSession) => gateway<AdminDashboard>('dashboard', {}, session),
  participants: (session: AdminSession, query = '') => gateway<AdminParticipant[]>('participants', { query }, session),
  addParticipant: (session: AdminSession, name: string) =>
    gateway<EnrollmentResult>('addParticipant', { name }, session),
  updateParticipant: (session: AdminSession, id: string, name: string) =>
    gateway<boolean>('updateParticipant', { id, name }, session),
  issueEnrollmentCode: (session: AdminSession, id: string) =>
    gateway<EnrollmentResult>('issueEnrollmentCode', { id }, session),
  deleteParticipant: (session: AdminSession, id: string) => gateway<boolean>('deleteParticipant', { id }, session),
  prepareDraw: (session: AdminSession) => gateway<{ participant_count: number }>('prepareDraw', {}, session),
  launchDraw: (session: AdminSession) => gateway<{ started_at: string }>('launchDraw', {}, session),
  resetDraw: (session: AdminSession) => gateway<boolean>('resetDraw', {}, session),
}
