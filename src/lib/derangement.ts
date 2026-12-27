/** Sattolo's algorithm: a uniform random single-cycle permutation, hence no fixed point for n >= 2. */
export function createDerangement<T>(items: readonly T[], random: () => number = Math.random): T[] {
  if (items.length < 2) throw new Error('Au moins deux participants sont nécessaires.')
  const result = [...items]
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * i)
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

export function isDerangement<T>(senders: readonly T[], recipients: readonly T[]): boolean {
  return senders.length === recipients.length && new Set(recipients).size === recipients.length && senders.every((sender, index) => sender !== recipients[index])
}
