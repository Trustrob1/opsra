// HOTEL-BANK-1: which branches still have no bank account, and remembering that "Add bank account" was pressed.

/** lists[i] = the accounts of properties[i], or null when they could not be read (then we do not warn about it). */
export const missingBank = (properties, lists) =>
  (properties || []).filter((p, i) => Array.isArray(lists?.[i]) && !lists[i].some((a) => a.kind === 'bank' && a.active !== false))

// Picking another branch starts the hotel screen afresh, so the wish to open Payment accounts is kept here.
let wanted = false
export const wantAccounts = () => { wanted = true }
export const accountsWanted = () => wanted
export const clearWanted = () => { wanted = false }
