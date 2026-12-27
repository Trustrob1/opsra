// HOTEL-OPENING-1: the sums on the "Guests already staying" list (money in kobo, dates 'YYYY-MM-DD').
const at = (d) => Date.parse(`${d}T12:00:00Z`)
const between = (a, b) => Math.round((at(b) - at(a)) / 86400000)

export const digits = (v) => String(v ?? '').replace(/[^0-9]/g, '').slice(0, 10)
export const commas = (v) => digits(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
export const kobo = (v) => Number(digits(v) || 0) * 100

/** Nights charged so far: the whole stay, or every night up to tonight when the leaving date is not known. */
export function nights(arrived, leaves, today) {
  if (!arrived || arrived > today) return 0
  return Math.max(0, leaves ? between(arrived, leaves) : between(arrived, today) + 1)
}

export const owes = (row, today) => nights(row.arrived, row.leaves, today) * kobo(row.rate) - kobo(row.paid)

/** A line with nothing typed in it is not sent. */
export const used = (row) => Boolean(row.name.trim() || row.unit_id || row.arrived || row.paid || row.deposit)

export function problem(row, today) {
  if (!row.name.trim()) return 'Enter the guest’s name.'
  if (!row.unit_id) return 'Choose the room.'
  if (!row.arrived) return 'Enter the date they arrived.'
  if (row.arrived > today) return 'The arrival date can’t be after today.'
  if (row.leaves && (row.leaves < today || row.leaves <= row.arrived)) return 'The leaving date must be today or later, and after they arrived.'
  if (!kobo(row.rate)) return 'Enter the price per night.'
  return ''
}

export const toGuest = (row) => ({
  guest_name: row.name.trim(), unit_id: row.unit_id, arrived: row.arrived, leaves: row.leaves || null,
  rate_kobo: kobo(row.rate), paid_kobo: kobo(row.paid), deposit_kobo: kobo(row.deposit),
})
