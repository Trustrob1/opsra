// UPLOAD-STEPS-1: how far each step of a spreadsheet upload has got (no React, so it can be tested with node).

/** groups [{ label, count }] are saved one after the other; empty ones are left out. */
export function stepList(groups, done) {
  let before = 0
  return groups.filter((g) => g.count > 0).map((g) => {
    const mine = Math.min(g.count, Math.max(0, done - before))
    const state = mine >= g.count ? 'done' : done >= before ? 'now' : 'wait'
    before += g.count
    return { label: g.label, count: g.count, done: mine, state }
  })
}
