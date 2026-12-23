/** BRANCHES-3a — one colour per branch, by its place in the list. */
const COLOURS = [
  { bg: '#E4EDFD', ink: '#1F54B8', dot: '#2467E3' },
  { bg: '#EEE6FB', ink: '#5B2BB5', dot: '#7C3AED' },
  { bg: '#DDF3E6', ink: '#136B3A', dot: '#1E9E57' },
  { bg: '#FFF1D6', ink: '#7A4E00', dot: '#D98E04' },
]
export const branchColour = (i) => COLOURS[Math.max(0, i) % COLOURS.length]
