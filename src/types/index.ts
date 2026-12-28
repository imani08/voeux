export type PublicParticipant = {
  id: string
  display_name: string
  has_drawn: boolean
  is_activated: boolean
}

export type DrawStatus = {
  participant_count: number
  revealed_count: number
  is_complete: boolean
  has_started: boolean
}

export type DrawResult = {
  recipient_name: string
  already_revealed: boolean
}

export type AdminParticipant = PublicParticipant & {
  created_at: string
}

export type AdminDashboard = {
  participant_count: number
  revealed_count: number
  remaining_count: number
  state: 'ready' | 'in_progress' | 'complete'
  started_at: string | null
  prepared_at: string | null
}
