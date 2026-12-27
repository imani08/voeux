import { describe, expect, it } from 'vitest'
import { cleanParticipantName, sameParticipantName, RESET_CONFIRMATION } from '../src/lib/admin-validation'

class AdminContract {
  state: 'ready' | 'in_progress' | 'complete' = 'ready'
  participants: string[] = []
  assignments = new Map<string, string>()
  constructor(private readonly secret: string) {}
  private allowed(value: string) { return value === this.secret }
  add(secret: string, name: string) {
    if (!this.allowed(secret)) return false
    const next = cleanParticipantName(name)
    if (!next || this.state !== 'ready' || this.participants.some((person) => sameParticipantName(person, next))) return false
    this.participants.push(next); return true
  }
  launch(secret: string) { if (!this.allowed(secret) || this.state !== 'ready' || this.participants.length < 2) return false; this.state = 'in_progress'; return true }
  results(secret: string) { return this.allowed(secret) && this.state === 'complete' ? [...this.assignments] : [] }
  reset(secret: string, confirmation: string) { if (!this.allowed(secret) || confirmation !== RESET_CONFIRMATION) return false; this.assignments.clear(); this.state = 'ready'; return true }
}

describe('shared-secret administration contract', () => {
  it('refuses operations without the secret or with an incorrect secret', () => {
    const admin = new AdminContract('vault-secret')
    expect(admin.add('', 'Ana')).toBe(false)
    expect(admin.add('wrong', 'Ana')).toBe(false)
    expect(admin.participants).toEqual([])
  })
  it('adds participants, rejects case-insensitive duplicates, then locks after launch', () => {
    const admin = new AdminContract('vault-secret')
    expect(admin.add('vault-secret', 'Ana')).toBe(true)
    expect(admin.add('vault-secret', 'ana')).toBe(false)
    expect(admin.add('vault-secret', 'Bo')).toBe(true)
    expect(admin.launch('vault-secret')).toBe(true)
    expect(admin.add('vault-secret', 'Cam')).toBe(false)
  })
  it('hides results before completion and resets assignments without removing participants', () => {
    const admin = new AdminContract('vault-secret')
    admin.add('vault-secret', 'Ana'); admin.add('vault-secret', 'Bo'); admin.launch('vault-secret')
    admin.assignments.set('Ana', 'Bo'); admin.assignments.set('Bo', 'Ana')
    expect(admin.results('vault-secret')).toEqual([])
    expect(admin.reset('vault-secret', 'incorrect')).toBe(false)
    expect(admin.reset('vault-secret', RESET_CONFIRMATION)).toBe(true)
    expect(admin.participants).toEqual(['Ana', 'Bo'])
    expect(admin.assignments.size).toBe(0)
    expect(admin.state).toBe('ready')
  })
})
