/**
 * BRANCHES-3a — the one branch every hotel screen is showing. Picked in the header, remembered on this device.
 * The server decides which branches a person has; a remembered branch that is not theirs falls back to the first.
 */
import { create } from 'zustand'

const KEY = 'opsra_branch'
const saved = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }
const ALL = 'opsra_branch_all'      // BRANCHES-4a: Home shows every branch side by side
const savedAll = () => { try { return localStorage.getItem(ALL) === '1' } catch { return false } }
const keep = (key, value) => { try { localStorage.setItem(key, value) } catch { /* private window */ } }

export const pickBranch = (properties, id = saved()) =>
  (properties?.some((p) => p.id === id) ? id : properties?.[0]?.id || '')

export const useBranchStore = create((set) => ({
  branchId: saved(),
  properties: [],
  loadedFor: '',          // whose list this is: cleared when someone else signs in on the same device
  all: savedAll(),
  setBranch: (id) => { keep(KEY, id); keep(ALL, ''); set({ branchId: id, all: false }) },
  setAll: () => { keep(ALL, '1'); set({ all: true }) },
  setProperties: (properties) => set({ properties: properties || [] }),
}))

/** The property a hotel screen should show, out of the ones it loaded. */
export const useBranch = (properties) => pickBranch(properties, useBranchStore((s) => s.branchId))
