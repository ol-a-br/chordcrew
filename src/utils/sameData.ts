/**
 * True when two plain records hold the same data. Key order doesn't matter, and
 * a missing field equals an undefined one (Firestore never stores undefined).
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(key => sameData(x[key], y[key]))
}
