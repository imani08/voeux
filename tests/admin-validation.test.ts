import { describe, expect, it } from 'vitest'
import { cleanParticipantName, isMutableDraw, RESET_CONFIRMATION, sameParticipantName } from '../src/lib/admin-validation'

describe('administration validation contract', () => {
  it('normalizes names and detects duplicates regardless of case', () => {
    expect(cleanParticipantName('  Marie   Claire ')).toBe('Marie Claire')
    expect(sameParticipantName('Camille', 'camille')).toBe(true)
    expect(sameParticipantName('Camille', 'Camille R.')).toBe(false)
  })
  it('only permits participant changes before launch', () => {
    expect(isMutableDraw('ready')).toBe(true)
    expect(isMutableDraw('in_progress')).toBe(false)
    expect(isMutableDraw('complete')).toBe(false)
  })
  it('uses the exact reset phrase', () => {
    expect(RESET_CONFIRMATION).toBe('RÉINITIALISER LE TIRAGE')
    expect('REINITIALISER LE TIRAGE').not.toBe(RESET_CONFIRMATION)
  })
})
