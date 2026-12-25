// PICK-1: match what is typed against item names. Every typed word must appear; names that start with it come first.
export function matchOptions(options, q) {
  const text = String(q || '').trim().toLowerCase()
  if (!text) return options
  const words = text.split(/\s+/)
  const rank = (label) => (label.startsWith(text) ? 0 : label.split(/[^a-z0-9]+/).some((w) => w.startsWith(words[0])) ? 1 : 2)
  return options
    .map((o) => ({ o, label: String(o.label).toLowerCase() }))
    .filter((x) => words.every((w) => x.label.includes(w)))
    .sort((a, b) => rank(a.label) - rank(b.label))
    .map((x) => x.o)
}
