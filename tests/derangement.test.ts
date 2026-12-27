import { describe, expect, it } from 'vitest'
import { createDerangement, isDerangement } from '../src/lib/derangement'

function deterministicRandom(values: number[]) { let index = 0; return () => values[index++ % values.length] }
function check(size: number) { const senders = Array.from({ length: size }, (_, index) => `person-${index}`); const recipients = createDerangement(senders, deterministicRandom([.01, .91, .38, .76, .22, .55, .13])); expect(isDerangement(senders, recipients)).toBe(true); expect(new Set(recipients)).toEqual(new Set(senders)) }

describe('createDerangement', () => {
  it.each([2, 3, 5, 10, 50])('makes a complete derangement for %i participants', check)
  it('rejects a draw with fewer than two people', () => { expect(() => createDerangement([])).toThrow(/deux participants/); expect(() => createDerangement(['Ana'])).toThrow(/deux participants/) })
  it('never maps a sender to themselves over many random draws', () => { const people = Array.from({ length: 50 }, (_, i) => i); for (let run = 0; run < 100; run += 1) { const result = createDerangement(people); expect(isDerangement(people, result)).toBe(true) } })
})
