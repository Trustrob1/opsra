// STAYOVER-1: the words and rules for stay-over cleaning on the housekeeping screens. No React here, so it can be tested alone.

/** What kind of clean this room is waiting for: 'stayover', 'checkout', or '' (a manual job, or none). */
export const jobOf = (u) => (u.task && ['open', 'cleaning', 'inspect'].includes(u.task.status) ? (u.task.source === 'stayover' ? 'stayover' : u.task.source === 'checkout' ? 'checkout' : '') : '')

export const JOB_WORD = { stayover: 'Stay-over', checkout: 'Check-out' }

/** A stay-over clean that has not been started can be declined by the guest. */
export const canDecline = (u) => !!u.task && u.task.source === 'stayover' && u.task.status === 'open'

/** "Mrs Obi · night 3" for a room with a guest staying. */
export const stayText = (u) => (u.stay ? [u.stay.guest_name, `night ${u.stay.night}`].filter(Boolean).join(' · ') : '')

export const JOB_FILTERS = [['all', 'All'], ['checkout', 'Check-out'], ['stayover', 'Stay-over'], ['declined', 'Declined']]

/** Rooms for the chosen kind of clean. 'declined' = guests who declined today's clean (their rooms are clean again, so no job). */
export const byJob = (units, job) => (job === 'declined' ? units.filter((u) => u.declined_today) : job === 'all' || !job ? units : units.filter((u) => jobOf(u) === job))

/** Cleaner's list in two groups: check-out rooms first (the next guest is waiting), then stay-overs. */
export function cleanerGroups(units) {
  const stay = units.filter((u) => jobOf(u) === 'stayover')
  const rest = units.filter((u) => jobOf(u) !== 'stayover')
  return stay.length ? [['Check-out first', rest], ['Stay-over', stay]].filter(([, l]) => l.length) : [['', units]]
}

/** "Clean every 2 days": the line under the setting. */
export const everyText = (n) => (Number(n) === 1 ? 'Every morning.' : `Every ${n} days after the guest arrives.`)
