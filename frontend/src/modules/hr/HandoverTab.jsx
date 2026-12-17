/** HR-3 — a department's handovers day by day, what is still open, and its checklist. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ListChecks, Plus, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox, Pager } from '../accounts/accountsUi'
import { getHandovers, saveChecklist, addIssue, doneIssue, hrError } from '../../services/hr.service'
import { addDays, dayLong, shortTime } from './hrLogic'
import { Section, Row, Empty, Tag } from './hrUi'
import { Issue } from './ClockCard'

const PAGE = 8

function Checklist({ department, on, items, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const [use, setUse] = useState(on)
  const [list, setList] = useState(() => (items.length ? items.map((i) => ({ ...i, key: i.id })) : [{ key: 'new0', label: '', hint: '' }]))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (key, field, value) => setList((l) => l.map((i) => (i.key === key ? { ...i, [field]: value } : i)))
  const save = () => {
    setBusy(true); setErr('')
    saveChecklist({ department_id: department.id, on: use, items: list.filter((i) => i.label.trim()).map(({ id, label, hint }) => ({ id: id || null, label, hint: hint || null })) })
      .then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={`Handover checklist · ${department.name}`}
      footer={<><button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <ErrorBox>{err}</ErrorBox>
      <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={use} onChange={(e) => setUse(e.target.checked)} />
        <span><b>Ask this department for a handover</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Turn off for teams that work one shift only</span></span></label>
      {use && <>
        {list.map((i, n) => (
          <div key={i.key} style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 10, display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <div style={{ flex: 1, display: 'grid', gap: 8 }}>
              <Field label={`Tick box ${n + 1}`}><input style={inp} maxLength={80} value={i.label} placeholder="Bar store key" onChange={(e) => set(i.key, 'label', e.target.value)} /></Field>
              <input style={inp} maxLength={120} aria-label={`Instruction for tick box ${n + 1}`} value={i.hint || ''} placeholder="Instruction (optional)" onChange={(e) => set(i.key, 'hint', e.target.value)} />
            </div>
            <button type="button" aria-label={`Remove tick box ${n + 1}`} style={{ ...btnG, padding: '0 10px' }} onClick={() => setList((l) => l.filter((x) => x.key !== i.key))}><Trash2 size={15} /></button>
          </div>
        ))}
        <button type="button" style={{ ...btnG, alignSelf: 'start' }} onClick={() => setList((l) => [...l, { key: `new${Date.now()}`, label: '', hint: '' }])}><Plus size={15} />Add a tick box</button>
      </>}
    </Panel>
  )
}

const STATE = { received: ['Received', 'ok'], waiting: ['Waiting to be received', 'warn'], on: ['Shift still on', 'off'], none: ['Nothing left', 'warn'] }

export default function HandoverTab({ team, start }) {
  const isMobile = useIsMobile()
  const [deptId, setDeptId] = useState(start?.department_id || team.departments[0]?.id || '')
  const [day, setDay] = useState(start?.day || team.today)
  const [data, setData] = useState(null)
  const [open, setOpen] = useState({})
  const [offset, setOffset] = useState(0)
  const [issue, setIssue] = useState('')
  const [edit, setEdit] = useState(false)
  const [tick, setTick] = useState(0)
  const [err, setErr] = useState('')
  const dept = team.departments.find((d) => d.id === deptId)
  useEffect(() => {
    if (!deptId) return undefined
    let live = true
    getHandovers(deptId, day).then((r) => { if (live) { setData(r); setErr('') } }).catch((e) => { if (live) setErr(hrError(e, 'Could not load handovers.')) })
    return () => { live = false }
  }, [deptId, day, tick])
  const again = useCallback(() => { setEdit(false); setTick((t) => t + 1) }, [])
  const act = (p) => { setErr(''); p.then(again).catch((e) => setErr(hrError(e))) }
  const add = () => { if (issue.trim()) act(addIssue({ department_id: deptId, title: issue.trim() }).then(() => setIssue(''))) }
  if (!dept) return <div style={{ ...card, color: ds.gray }}>Add a department first, under Departments.</div>
  const square = { ...btnG, minHeight: 40, padding: '0 10px' }

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <select aria-label="Department" style={{ ...inp, width: 'auto', maxWidth: 230, flex: isMobile ? '1 1 100%' : 'none' }} value={deptId} onChange={(e) => { setDeptId(e.target.value); setData(null); setOffset(0); setOpen({}) }}>
          {team.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: isMobile ? '1 1 100%' : 'none' }}>
          <button type="button" aria-label="Day before" style={square} onClick={() => { setDay((d) => addDays(d, -1)); setOpen({}) }}><ChevronLeft size={16} /></button>
          <b style={{ minWidth: 120, textAlign: 'center', fontSize: 14, flex: isMobile ? 1 : 'none' }}>{dayLong(day)}</b>
          <button type="button" aria-label="Day after" style={square} onClick={() => { setDay((d) => addDays(d, 1)); setOpen({}) }}><ChevronRight size={16} /></button>
        </div>
        {!isMobile && <span style={{ flex: 1 }} />}
        <button type="button" disabled={!data} style={disabled({ ...square, flex: isMobile ? 1 : 'none' }, !data)} onClick={() => setEdit(true)}><ListChecks size={15} />Checklist</button>
      </div>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1.5fr) minmax(0,1fr)', alignItems: 'start' }}>
        <Section title="Handovers">
          {!data && !err && <Empty><Loading list /></Empty>}
          {data && !data.on && <Empty>This department is not asked for a handover. Turn it on under Checklist.</Empty>}
          {data?.handovers.map((h, i) => {
            const key = h.id || `s${h.shift_id}`
            const isOpen = !!h.id && (open[key] ?? i === data.handovers.findIndex((x) => x.id))
            const [label, tone] = STATE[h.state]
            return (
              <div key={key}>
                <button type="button" aria-expanded={isOpen} disabled={!h.id} onClick={() => setOpen((o) => ({ ...o, [key]: !isOpen }))}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, minHeight: 46, padding: '0 16px', border: 0, borderBottom: `1px solid ${ds.border}`, background: '#F8F9FB', cursor: h.id ? 'pointer' : 'default', fontFamily: ds.fontDm, color: ds.dark, textAlign: 'left' }}>
                  {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}<b style={{ flex: 1 }}>{h.shift_name ? `${h.shift_name} shift` : 'Without a rostered shift'}</b>
                  <Tag tone={tone}>{label}</Tag>
                </button>
                {isOpen && <>
                  {h.notes.map((n, x) => <div key={x} style={{ padding: '10px 16px', borderBottom: '1px solid #EEF0F4', fontSize: 14 }}>{n.text ? `“${n.text}”` : 'No note.'}<div style={{ fontSize: 12.5, color: ds.gray }}>{n.name} · clocked out {shortTime(n.at)}</div></div>)}
                  {h.ticks.map((t) => <Row key={t.id}><b>{t.label}</b><span style={{ fontSize: 13, fontWeight: 700, color: t.done ? '#146C3B' : '#9A4D00' }}>{t.done ? 'Ticked' : 'Not ticked'}</span></Row>)}
                  {h.problem && <div style={{ padding: '10px 16px', background: '#FFF3E0', color: '#8A5200', fontSize: 13.5, fontWeight: 600 }}>Problem: {h.problem}</div>}
                  {h.received_name && <div style={{ padding: '9px 16px', fontSize: 13, color: ds.gray, borderBottom: '1px solid #EEF0F4' }}>Received by <b style={{ color: ds.dark }}>{h.received_name}</b> at {shortTime(h.received_at)}</div>}
                </>}
              </div>
            )
          })}
          {data && data.on && !data.handovers.length && <Empty>No shift has been worked on this day yet.</Empty>}
        </Section>
        <Section title="Open issues" hint="Stay until someone marks them done">
          {data?.issues.slice(offset, offset + PAGE).map((x) => <Issue key={x.id} issue={x} onDone={(id) => act(doneIssue(id))} />)}
          {data && !data.issues.length && <Empty>Nothing is open.</Empty>}
          {data && data.issues.length > PAGE && <Pager offset={offset} size={PAGE} total={data.issues.length} onPage={setOffset} />}
          <div style={{ display: 'flex', gap: 8, padding: 12 }}>
            <input style={{ ...inp, flex: 1, minWidth: 0 }} aria-label="New issue" maxLength={120} placeholder="Add an issue" value={issue} onChange={(e) => setIssue(e.target.value)} />
            <button type="button" style={btnG} aria-label="Add this issue" onClick={add}><Plus size={15} /></button>
          </div>
        </Section>
      </div>
      {edit && data && <Checklist department={dept} on={data.on} items={data.items} onClose={() => setEdit(false)} onSaved={again} />}
    </>
  )
}
