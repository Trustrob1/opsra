/**
 * BRANCHES-3a — the branch name at the top of every hotel screen; a list when the person has more than one.
 */
import { useEffect } from 'react'
import { ChevronDown } from 'lucide-react'
import { getProperties } from '../../services/hospitality.service'
import { pickBranch, useBranchStore } from './branchStore'
import { branchColour } from './branchColours'

export default function BranchSwitcher({ userId, compact }) {
  const properties = useBranchStore((s) => s.properties)
  const stored = useBranchStore((s) => s.branchId)
  useEffect(() => {
    let live = true
    if (useBranchStore.getState().loadedFor !== userId) useBranchStore.setState({ properties: [], loadedFor: userId })
    getProperties().then((p) => { if (live) useBranchStore.getState().setProperties(p) }).catch(() => {})
    return () => { live = false }
  }, [userId])

  if (!properties.length) return null
  const current = pickBranch(properties, stored)
  const at = properties.findIndex((p) => p.id === current)
  const c = branchColour(at)
  const many = properties.length > 1
  const pill = { display: 'inline-flex', alignItems: 'center', gap: 8, position: 'relative', minHeight: 40, maxWidth: compact ? 140 : 280,
    padding: '0 14px', borderRadius: 999, background: c.bg, color: c.ink, fontSize: 14.5, fontWeight: 700 }
  return (
    <span style={pill} title={properties[at].name}>
      <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 999, background: c.dot, flex: 'none' }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{properties[at].name}</span>
      {many && <ChevronDown size={16} aria-hidden="true" style={{ flex: 'none' }} />}
      {many && (
        <select aria-label="Branch" value={current} onChange={(e) => useBranchStore.getState().setBranch(e.target.value)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', fontSize: 16 }}>
          {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>)}
    </span>
  )
}
