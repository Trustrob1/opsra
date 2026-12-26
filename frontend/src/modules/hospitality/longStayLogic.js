// LONG-STAY-1: the small sums behind the long stay screens (kept apart so they can be tested).

/** How many nights `kobo` covers. Free nights come after every `every` paid nights. */
export function coverage(kobo, rateKobo, every, free) {
  if (!(rateKobo > 0) || !(kobo >= rateKobo)) return { nights: 0, paid: 0, free: 0 }
  const paid = Math.floor(kobo / rateKobo)
  // a free block starts once `every` paid nights of its round are used up
  const given = every > 0 && free > 0 ? Math.floor(paid / every) * free : 0
  return { nights: paid + given, paid, free: given }
}

export const PAYS = [['weekly', 'Weekly'], ['monthly', 'Monthly'], ['any', 'As they choose']]
export const LEAVE_RULES = [
  ['regular', 'Charge the nights stayed at the regular rate', 'The rest of the money goes back to the guest.'],
  ['no_refund', 'No refund for the current paid period', 'The hotel keeps the unused money.'],
  ['manager', 'Manager decides each time', 'A manager checks the guest out and can keep part of it.'],
]

/** The line shown for a long stay wherever a departure date would be. */
export const daysWord = (n) => (n === 1 ? '1 day left' : n > 0 ? `${n} days left` : n === 0 ? 'money ends today' : `${-n} day${n === -1 ? '' : 's'} behind`)
