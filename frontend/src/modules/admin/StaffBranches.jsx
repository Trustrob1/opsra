/**
 * BRANCHES-3a — Team: which branches a person works at. Nothing ticked means every branch.
 */
import { useState } from 'react'
import { setStaffBranches, hospError } from '../../services/hospitality.service'
import { branchColour } from '../hospitality/branchColours'

const chip = { padding: '3px 10px', borderRadius: 99, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }
const btn = { flex: 1, minHeight: 46, borderRadius: 12, fontSize: 14.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }

export function BranchChips({ properties, ids }) {
  if (!ids?.length) return <span style={{ ...chip, background: '#F0F1F5', color: '#1B1F28' }}>All branches</span>
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
      {properties.map((p, i) => (ids.includes(p.id)
        ? <span key={p.id} style={{ ...chip, background: branchColour(i).bg, color: branchColour(i).ink }}>{p.name}</span> : null))}
    </span>
  )
}

export default function StaffBranchesModal({ user, properties, ids, onClose, onSaved }) {
  const [chosen, setChosen] = useState(ids || [])
  const [every, setEvery] = useState(!ids?.length)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const toggle = (id) => { setEvery(false); setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])) }
  const save = async () => {
    if (!every && !chosen.length) { setErr('Tick at least one branch, or choose every branch.'); return }
    setBusy(true); setErr('')
    try { await setStaffBranches(user.id, every ? [] : chosen); onSaved() } catch (e) { setErr(hospError(e)); setBusy(false) }
  }
  const row = (on, label, onChange, key) => (
    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 48, padding: '0 14px', borderRadius: 12, cursor: 'pointer',
      border: `1.5px solid ${on ? '#2467E3' : '#E1E5EC'}`, background: on ? '#E4EDFD' : '#fff', fontSize: 15, fontWeight: 700 }}>
      <input type="checkbox" checked={on} onChange={onChange} style={{ width: 20, height: 20 }} />{label}
    </label>)
  return (
    <div role="dialog" aria-modal="true" aria-label={`Where ${user.full_name} works`} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 22, width: '100%', maxWidth: 420, maxHeight: '90vh', overflowY: 'auto', color: '#1B1F28' }}>
        <div style={{ fontSize: 17, fontWeight: 800 }}>{user.full_name}</div>
        <div style={{ fontSize: 13.5, color: '#5B6270', marginTop: 2 }}>Role: {user.roles?.name || 'none'} (unchanged)</div>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#5B6270', margin: '18px 0 10px' }}>Works at</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {properties.map((p) => row(!every && chosen.includes(p.id), p.name, () => toggle(p.id), p.id))}
          {row(every, 'Every branch, including new ones', () => { setEvery((v) => !v); setChosen([]) }, 'every')}
        </div>
        <p style={{ margin: '14px 0 0', fontSize: 13.5, color: '#5B6270', lineHeight: 1.5 }}>
          They only see the hotel screens of the branches ticked. A change takes effect within a minute.</p>
        {err && <div role="alert" style={{ marginTop: 10, color: '#B42318', fontSize: 13.5 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button type="button" autoFocus onClick={onClose} style={{ ...btn, background: '#fff', color: '#1B1F28', border: '1.5px solid #E1E5EC' }}>Cancel</button>
          <button type="button" onClick={save} disabled={busy} style={{ ...btn, background: '#2467E3', color: '#fff', border: 0 }}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  )
}
