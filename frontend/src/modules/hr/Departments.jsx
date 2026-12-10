/** HR-1 — the departments of the business and what each one looks like. */
import { useState } from 'react'
import { ChevronRight, Pencil, Plus, Search, Users } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { ErrorBox } from '../accounts/accountsUi'
import { addUsualDepartments, hrError } from '../../services/hr.service'
import { shiftHours } from './hrLogic'
import { Face, Empty, Row } from './hrUi'
import DepartmentForm from './DepartmentForm'

const Block = ({ title, children }) => (
  <div style={{ borderBottom: `1px solid ${ds.border}` }}>
    <h3 style={{ margin: 0, padding: '12px 16px 6px', fontSize: 14.5 }}>{title}</h3>
    {children}
  </div>
)

export default function Departments({ setup, onChanged, onSeePeople }) {
  const isMobile = useIsMobile()
  const [picked, setPicked] = useState('')
  const [q, setQ] = useState('')
  const [form, setForm] = useState(null)        // 'new' | 'edit'
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const all = setup.departments.filter((d) => d.is_active)
  const shown = all.filter((d) => d.name.toLowerCase().includes(q.trim().toLowerCase()))
  const current = all.find((d) => d.id === picked) || (isMobile ? null : all[0])
  const person = (id) => setup.people.find((p) => p.id === id)
  const names = new Set(all.map((d) => d.name.toLowerCase()))
  const missingUsual = setup.properties.length > 0 && setup.usual_departments.some((n) => !names.has(n.toLowerCase()))

  const addUsual = () => {
    setBusy(true); setErr('')
    addUsualDepartments().then(onChanged).catch((e) => setErr(hrError(e))).finally(() => setBusy(false))
  }
  const lead = (label, id, sub) => {
    const p = person(id)
    return (
      <Block title={label}>
        {p ? <Row><span style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Face name={p.name} /><span><b>{p.name}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{sub}</span></span></span></Row> : <Empty>Not set yet.</Empty>}
      </Block>
    )
  }

  return (
    <>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : '300px minmax(0,1fr)', alignItems: 'start' }}>
        {(!isMobile || !current) && (
          <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
            <div style={{ position: 'relative', padding: 12, borderBottom: `1px solid ${ds.border}` }}>
              <Search size={17} color={ds.gray} style={{ position: 'absolute', left: 24, top: 25 }} />
              <input style={{ ...inp, paddingLeft: 36 }} aria-label="Search departments" placeholder="Search department" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {shown.map((d) => {
              const on = current?.id === d.id
              return (
                <button key={d.id} type="button" onClick={() => setPicked(d.id)} aria-pressed={on}
                  style={{ width: '100%', display: 'flex', gap: 10, alignItems: 'center', padding: '10px 14px', border: 0, borderBottom: '1px solid #EEF0F4', background: on ? ds.mint : '#fff', textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer' }}>
                  <span style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 14.5 }}>{d.name}</b>
                    <span style={{ display: 'block', fontSize: 12.5, color: person(d.head_staff_id) ? ds.gray : '#9A4D00' }}>{person(d.head_staff_id) ? `Head: ${person(d.head_staff_id).name}` : 'No head yet'}</span></span>
                  <span style={{ fontSize: 13, color: ds.gray, fontWeight: 700 }}>{d.people}</span>
                  <ChevronRight size={15} color={on ? ds.teal : ds.gray} />
                </button>
              )
            })}
            {!all.length && <Empty>No departments yet.</Empty>}
            <div style={{ display: 'grid', gap: 8, padding: 12 }}>
              <button type="button" style={btnP} onClick={() => setForm('new')}><Plus size={16} />New department</button>
              {missingUsual && <button type="button" disabled={busy} style={disabled(btnG, busy)} onClick={addUsual}>Add the usual hotel departments</button>}
            </div>
          </div>
        )}
        {current && (
          <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
            {isMobile && <button type="button" style={{ ...btnG, margin: 12, minHeight: 34 }} onClick={() => setPicked('')}>All departments</button>}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', borderBottom: `1px solid ${ds.border}` }}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ fontSize: 12.5, color: ds.gray }}>{current.people} {current.people === 1 ? 'person' : 'people'} · {current.with_login} can sign in to Opsra</div>
                <h2 style={{ margin: 0, fontSize: 19 }}>{current.name}</h2>
              </div>
              <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => onSeePeople(current.id)}><Users size={15} />See people</button>
              <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => setForm('edit')}><Pencil size={15} />Edit</button>
            </div>
            {lead('Head of department', current.head_staff_id, 'Leads the department')}
            {lead('Deputy', current.deputy_staff_id, 'Stands in when the head is away')}
            <Block title="Job titles and what they can open in Opsra">
              {current.job_titles.map((t) => <Row key={t.name}><b>{t.name}</b><span style={{ color: ds.gray }}>{setup.roles.find((r) => r.id === t.role_id)?.name || 'No Opsra access'}</span></Row>)}
              {!current.job_titles.length && <Empty>No job titles yet.</Empty>}
            </Block>
            <Block title="Shifts and the fewest people needed">
              {current.shifts.map((s) => <Row key={s.id} wrap><b style={{ flex: 1 }}>{s.name}</b><span style={{ flex: 2 }}>{shiftHours(s)}</span><span style={{ color: ds.gray }}>{s.min_staff} {s.min_staff === 1 ? 'person' : 'people'}</span></Row>)}
              {!current.shifts.length && <Empty>No shifts set. The roster will use these.</Empty>}
            </Block>
            <Block title="Where they work">
              {current.areas.length ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 16px 12px' }}>{current.areas.map((a) => <span key={a} style={{ border: `1px solid ${ds.border}`, borderRadius: 999, padding: '4px 12px', fontSize: 13, fontWeight: 600 }}>{a}</span>)}</div> : <Empty>Not set.</Empty>}
            </Block>
            {current.teams.length > 0 && <Block title="Teams"><div style={{ padding: '0 16px 12px', fontSize: 13.5 }}>{current.teams.join(', ')}</div></Block>}
            <Row><span style={{ color: ds.gray }}>Accounts cost group</span><b>{current.cost_group || '—'}</b></Row>
            {setup.properties.length > 0 && <Row><span style={{ color: ds.gray }}>Branch</span><b>{setup.properties.find((p) => p.id === current.property_id)?.name || 'All branches'}</b></Row>}
          </div>
        )}
      </div>
      {form && <DepartmentForm setup={setup} department={form === 'edit' ? current : null} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); setPicked(id); onChanged() }} />}
    </>
  )
}
