/**
 * BRANCHES-3a — the one branch every hotel screen is showing. Picked in the header, remembered on this device.
 * The server decides which branches a person has; a remembered branch that is not theirs falls back to the first.
 */
import { create } from 'zustand'

const KEY = 'opsra_branch'
const saved = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }

export const pickBranch = (properties, id = saved()) =>
  (properties?.some((p) => p.id === id) ? id : properties?.[0]?.id || '')

export const useBranchStore = create((set) => ({
  branchId: saved(),
  properties: [],
  loadedFor: '',          // whose list this is: cleared when someone else signs in on the same device
  setBranch: (id) => { try { localStorage.setItem(KEY, id) } catch { /* private window */ } set({ branchId: id }) },
  setProperties: (properties) => set({ properties: properties || [] }),
}))

/** The property a hotel screen should show, out of the ones it loaded. */
export const useBranch = (properties) => pickBranch(properties, useBranchStore((s) => s.branchId))
