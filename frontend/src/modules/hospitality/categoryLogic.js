// CATEGORY-1: category names without near-copies (no React here, so it can be tested).
const key = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase()

/** One name per category whatever its capitals or spacing, A to Z. The first spelling seen wins. */
export function categoryNames(all) {
  const seen = new Map()
  for (const n of all) if (key(n) && !seen.has(key(n))) seen.set(key(n), String(n).trim())
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}
/** What to save: the existing spelling when the typed name already exists, else the typed name tidied. */
export function matchCategory(typed, names) {
  const k = key(typed)
  return categoryNames(names).find((n) => key(n) === k) || String(typed || '').trim().replace(/\s+/g, ' ')
}
