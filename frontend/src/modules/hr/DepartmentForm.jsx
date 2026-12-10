/** HR-1 — create or change a department: who leads it, its job titles, places of work and shifts. */
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, lab, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { saveDepartment, hrError } from '../../services/hr.service'
import { endsNextDay, two } from './hrLogic'

const newShift = () => ({ name: '', start: '', end: '', start2: null, end2: null, min_staff: 1 })

export default function DepartmentForm({ setup, department, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const d = department
  const [name, setName] = useState(d?.name || '')
  const [head, setHead] = useState(d?.head_staff_id || '')
  const [deputy, setDeputy] = useState(d?.deputy_staff_id || '')
  const [titles, setTitles] = useState(d?.job_titles || [])
  const [areas, setAreas] = useState((d?.areas || []).join(', '))
  const [shifts, setShifts] = useState(d?.shifts || [])
  const [group, setGroup] = useState(d?.cost_group || '')
  const [branch, setBranch] = useState(d?.property_id || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const send = (body) => {
    setBusy(true); setErr('')
    saveDepartment(d?.id, body).then((r) => onSaved(r.id)).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  const save = () => send({
    name, head_staff_id: head || null, deputy_staff_id: deputy || null,
    job_titles: titles.filter((t) => t.name.trim()).map((t) => ({ name: t.name.trim(), role_id: t.role_id || null })),
    areas: areas.split(',').map((a) => a.trim()).filter(Boolean),
    shifts: shifts.map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name, start: s.start || null, end: s.end || null, start2: s.start2 || null, end2: s.end2 || null, min_staff: Number(s.min_staff) || 0 })),
    cost_group: group || null, property_id: branch || null,
  })

  const person = (label, value, set) => (
    <Field label={label}>
      <select style={inp} value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Not set</option>
        {setup.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </Field>
  )
  const edit = (set, i, k, v) => set((rows) => rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  const bin = (set, i, label) => <button type="button" aria-label={label} style={{ ...btnG, minHeight: 42, padding: '0 10px', alignSelf: 'end' }} onClick={() => set((rows) => rows.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
  const time = (i, k, label) => <Field label={label}><input style={inp} type="time" value={shifts[i][k] || ''} onChange={(e) => edit(setShifts, i, k, e.target.value)} /></Field>
  const box = { border: `1px solid ${ds.border}`, borderRadius: 12, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }

  return (
    <Panel isMobile={isMobile} onClose={onClose} title={d ? 'Edit department' : 'New department'}
      footer={<>
        <button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={save}>{busy ? 'Saving…' : 'Save department'}</button>
      </>}>
      <ErrorBox>{err}</ErrorBox>
      <Field label="Department name"><input style={inp} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <div style={two(isMobile)}>{person('Head of department', head, setHead)}{person('Deputy', deputy, setDeputy)}</div>

      <div>
        <span style={lab}>Job titles and the Opsra role each starts with</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {titles.map((t, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) auto', gap: 8 }}>
              <input style={inp} aria-label="Job title" placeholder="Job title" maxLength={80} value={t.name} onChange={(e) => edit(setTitles, i, 'name', e.target.value)} />
              <select style={inp} aria-label={`Opsra role for ${t.name || 'this job title'}`} value={t.role_id || ''} onChange={(e) => edit(setTitles, i, 'role_id', e.target.value)}>
                <option value="">No Opsra access</option>
                {setup.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              {bin(setTitles, i, 'Remove job title')}
            </div>
          ))}
          <button type="button" style={{ ...btnG, alignSelf: 'start' }} onClick={() => setTitles((x) => [...x, { name: '', role_id: '' }])}><Plus size={15} />Add job title</button>
        </div>
      </div>

      <div>
        <span style={lab}>Shifts and the fewest people needed</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {shifts.map((s, i) => (
            <div key={s.id || i} style={box}>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 90px auto', gap: 8 }}>
                <Field label="Shift"><input style={inp} maxLength={40} placeholder="Day, Night" value={s.name} onChange={(e) => edit(setShifts, i, 'name', e.target.value)} /></Field>
                <Field label="At least"><input style={inp} type="number" min={0} max={500} value={s.min_staff} onChange={(e) => edit(setShifts, i, 'min_staff', e.target.value)} /></Field>
                {bin(setShifts, i, 'Remove shift')}
              </div>
              <div style={two(false)}>{time(i, 'start', 'From')}{time(i, 'end', 'To')}</div>
              {s.start2 !== null && s.start2 !== undefined && <div style={two(false)}>{time(i, 'start2', 'Back from')}{time(i, 'end2', 'To')}</div>}
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
                <input type="checkbox" checked={s.start2 !== null && s.start2 !== undefined} onChange={(e) => setShifts((rows) => rows.map((r, j) => (j === i ? { ...r, start2: e.target.checked ? '' : null, end2: e.target.checked ? '' : null } : r)))} />
                Split shift (a break, then back)
              </label>
              {endsNextDay(s) && <span style={{ fontSize: 12.5, color: ds.gray }}>Ends the next morning. It counts on the day it starts.</span>}
            </div>
          ))}
          <button type="button" style={{ ...btnG, alignSelf: 'start' }} onClick={() => setShifts((x) => [...x, newShift()])}><Plus size={15} />Add shift</button>
        </div>
      </div>

      <Field label="Where they work (separate with commas)"><input style={inp} value={areas} onChange={(e) => setAreas(e.target.value)} placeholder="Restaurant, Poolside bar, Kitchen" /></Field>
      <div style={two(isMobile)}>
        <Field label="Accounts cost group"><select style={inp} value={group} onChange={(e) => setGroup(e.target.value)}><option value="">Not set</option>{setup.cost_groups.map((g) => <option key={g} value={g}>{g}</option>)}</select></Field>
        {setup.properties.length > 0 && <Field label="Branch"><select style={inp} value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">All branches</option>{setup.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
      </div>
      {d && <button type="button" style={{ ...btnG, alignSelf: 'start', color: '#B42318' }} onClick={() => { if (window.confirm(`Close ${d.name}? Its history stays.`)) send({ is_active: false }) }}>Close this department</button>}
    </Panel>
  )
}
