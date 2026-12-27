export const RESET_CONFIRMATION = 'RÉINITIALISER LE TIRAGE'

export function cleanParticipantName(value: string) { return value.trim().replace(/\s+/g, ' ') }
export function sameParticipantName(first: string, second: string) { return cleanParticipantName(first).localeCompare(cleanParticipantName(second), 'fr', { sensitivity: 'accent' }) === 0 }
export function isMutableDraw(state: string) { return state === 'ready' }
