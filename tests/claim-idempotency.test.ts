import { describe, expect, it } from 'vitest'
import { createDerangement } from '../src/lib/derangement'

/** Mirrors the database contract: first request persists a whole mapping; retries return its same row. */
class AtomicDrawModel {
  private readonly assignments = new Map<string, string>()
  private readonly revealed = new Set<string>()
  constructor(private readonly people: string[]) {}
  claim(sender: string) {
    if (!this.assignments.size) { const targets = createDerangement(this.people); this.people.forEach((person, index) => this.assignments.set(person, targets[index])) }
    this.revealed.add(sender)
    return this.assignments.get(sender)
  }
  complete() { return this.revealed.size === this.people.length }
}
describe('claim contract', () => {
  it('is idempotent for a double click or refreshed page', () => { const model = new AtomicDrawModel(['Ana', 'Bo', 'Cam']); const first = model.claim('Ana'); expect(model.claim('Ana')).toBe(first); expect(model.complete()).toBe(false) })
  it('keeps one complete, duplicate-free mapping under simultaneous-style claims', () => { const people = Array.from({ length: 10 }, (_, i) => `p${i}`); const model = new AtomicDrawModel(people); const output = people.map((person) => model.claim(person)); expect(new Set(output).size).toBe(people.length); expect(output.every((recipient, index) => recipient !== people[index])).toBe(true); expect(model.complete()).toBe(true) })
  it('does not make global results available before every reveal', () => { const model = new AtomicDrawModel(['Ana', 'Bo']); model.claim('Ana'); expect(model.complete()).toBe(false); model.claim('Bo'); expect(model.complete()).toBe(true) })
})
