/**
 * BRANCHES-3a — the branch name at the top of every hotel screen; a list when the person has more than one.
 */
import { useEffect } from 'react'
import { ChevronDown } from 'lucide-react'
import { getProperties } from '../../services/hospitality.service'
import { pickBranch, useBranchStore } from './branchStore'
import { branchColour } from './branchColours'
import { goHosp } from './hospNav'

const ALL = 'all'
const INK = { bg: '#E7E9EE', ink: '#1B1F28', dot: '#1B1F28' }

export default function BranchSwitcher({ userId, compact, canAll, onHome }) {
  const properties = useBranchStore((s) => s.properties)
  const stored = useBranchStore((s) => s.branchId)
  const all = useBranchStore((s) => s.all)
  useEffect(() => {
    let live = true
    if (useBranchStore.getState().loadedFor !== userId) useBranchStore.setState({ properties: [], loadedFor: userId })
    getProperties().then((p) => { if (live) useBranchStore.getState().setProperties(p) }).catch(() => {})
    return () => { live = false }
  }, [userId])

  if (!properties.length) return null
  const current = pickBranch(properties, stored)
  const at = properties.findIndex((p) => p.id === current)
  const many = properties.length > 1
  const showAll = all && canAll && onHome && many     // BRANCHES-4a: elsewhere the pill names the branch being worked in
  const c = showAll ? INK : branchColour(at)
  const label = showAll ? 'All branches' : properties[at].name
  const choose = (v) => {
    if (v !== ALL) { useBranchStore.getState().setBranch(v); return }
    useBranchStore.getState().setAll()
    goHosp('hospitality')
  }
  const pill = { display: 'inline-flex', alignItems: 'center', gap: 8, position: 'relative', minHeight: 40, maxWidth: compact ? 140 : 280,
    padding: '0 14px', borderRadius: 999, background: c.bg, color: c.ink, fontSize: 14.5, fontWeight: 700 }
  return (
    <span style={pill} title={label}>
      <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 999, background: c.dot, flex: 'none' }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      {many && <ChevronDown size={16} aria-hidden="true" style={{ flex: 'none' }} />}
      {many && (
        <select aria-label="Branch" value={showAll ? ALL : current} onChange={(e) => choose(e.target.value)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', fontSize: 16 }}>
          {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {canAll && <option value={ALL}>All branches</option>}
        </select>)}
    </span>
  )
}
