/** HR-2 — leave types, rules and public holidays. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { getLeaveSettings, saveLeaveType, saveLeaveRules, addHoliday, removeHoliday, hrError } from '../../services/hr.service'
import { day, two } from './hrLogic'
import { Section, Row, Empty } from './hrUi'

const RULES = [
  ['prorate', 'New staff get a share of the year', 'Someone who joins in July gets half the annual days'],
  ['skip_off_days', 'Do not count rostered off days as leave', 'Only working days are taken from the balance'],
  ['skip_holidays', 'Public holidays are not counted as leave', 'You keep the list of holidays here'],
  ['warn_short', 'Warn when a shift would be short', 'It can still be approved'],
]
const gets = (t) => (t.after_months ? `After ${t.after_months} months` : 'Everyone')
const noteRule = (t) => (t.note_after_days === null ? 'No' : t.note_after_days ? `After ${t.note_after_days} days` : 'Yes')

function TypeForm({ type, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const s = (v) => (v === null || v === undefined ? '' : String(v))
  const [f, setF] = useState({ name: type?.name || '', days_per_year: s(type?.days_per_year), after_months: s(type?.after_months ?? 0), carry_max: s(type?.carry_max ?? 0), note_after_days: s(type?.note_after_days) })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const num = (v) => (v === '' ? null : Number(v))
  const send = (body) => { setBusy(true); setErr(''); saveLeaveType(type?.id, body).then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) }) }
  const field = (k, label, extra) => <Field label={label}><input style={inp} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} {...extra} /></Field>
  const n = { type: 'number', min: 0 }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={type ? 'Edit leave type' : 'New leave type'}
      footer={<><button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={() => send({ name: f.name, days_per_year: num(f.days_per_year), after_months: num(f.after_months) || 0, carry_max: num(f.carry_max) || 0, note_after_days: num(f.note_after_days) })}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <ErrorBox>{err}</ErrorBox>
      {field('name', 'Name', { maxLength: 60 })}
      <div style={two(isMobile)}>{field('days_per_year', 'Days a year (empty = no limit)', n)}{field('after_months', 'Only after (months)', n)}</div>
      <div style={two(isMobile)}>{field('carry_max', 'Unused days carried over (most)', n)}{field('note_after_days', 'Note needed above (days, empty = never)', n)}</div>
      {type && <button type="button" style={{ ...btnG, alignSelf: 'start', color: '#B42318' }} onClick={() => { if (window.confirm(`Stop using ${type.name}? Past leave stays.`)) send({ is_active: false }) }}>Stop using this type</button>}
    </Panel>
  )
}

export default function LeaveSettings({ onBack }) {
  const [data, setData] = useState(null)
  const [form, setForm] = useState(null)
  const [holiday, setHoliday] = useState({ date: '', name: '' })
  const [err, setErr] = useState('')
  const load = useCallback(() => getLeaveSettings().then((r) => { setData(r); setErr('') }).catch((e) => setErr(hrError(e))), [])
  useEffect(() => { load() }, [load])
  const act = (p) => p.then(load).catch((e) => setErr(hrError(e)))
  const add = () => { if (!holiday.date || !holiday.name.trim()) { setErr('Give the holiday a date and a name.'); return } act(addHoliday(holiday).then(() => setHoliday({ date: '', name: '' }))) }

  return (
    <>
      <button type="button" style={{ ...btnG, minHeight: 36, justifySelf: 'start' }} onClick={onBack}><ArrowLeft size={15} />Time off</button>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600 }}>These are starting suggestions. Change them to match your own policy and the law that applies to you.</div>
      {!data ? !err && <div style={{ color: ds.gray }}><Loading icon="hr" text="Getting leave settings…" /></div> : <>
        <Section title="Leave types and days allowed" action={<button type="button" style={{ ...btnP, minHeight: 34 }} onClick={() => setForm({})}><Plus size={15} />Add leave type</button>}>
          {data.types.map((t) => (
            <Row key={t.id}>
              <span style={{ minWidth: 0 }}><b>{t.name}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{[t.days_per_year === null ? 'No limit' : `${t.days_per_year} days a year`, gets(t), t.carry_max ? `carry up to ${t.carry_max}` : null, `note: ${noteRule(t).toLowerCase()}`].filter(Boolean).join(' · ')}</span></span>
              <button type="button" style={{ ...btnG, minHeight: 32, flex: 'none' }} onClick={() => setForm({ type: t })}>Edit</button>
            </Row>
          ))}
        </Section>
        <Section title="Rules">
          {RULES.map(([k, label, sub]) => (
            <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 16px', borderBottom: '1px solid #EEF0F4' }}>
              <input type="checkbox" checked={!!data.rules[k]} onChange={(e) => act(saveLeaveRules({ [k]: e.target.checked }))} />
              <span><b style={{ fontSize: 13.5 }}>{label}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{sub}</span></span>
            </label>
          ))}
        </Section>
        <Section title="Public holidays">
          {data.holidays.map((h) => <Row key={h.id}><span><b>{h.name}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{day(h.date)}</span></span>
            <button type="button" aria-label={`Remove ${h.name}`} style={{ ...btnG, minHeight: 32, padding: '0 8px' }} onClick={() => act(removeHoliday(h.id))}><Trash2 size={15} /></button></Row>)}
          {!data.holidays.length && <Empty>No holidays added yet.</Empty>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: 12 }}>
            <input style={{ ...inp, width: 170 }} type="date" aria-label="Holiday date" value={holiday.date} onChange={(e) => setHoliday((h) => ({ ...h, date: e.target.value }))} />
            <input style={{ ...inp, flex: 1, minWidth: 160 }} aria-label="Holiday name" placeholder="Holiday name" maxLength={60} value={holiday.name} onChange={(e) => setHoliday((h) => ({ ...h, name: e.target.value }))} />
            <button type="button" style={btnG} onClick={add}><Plus size={15} />Add holiday</button>
          </div>
        </Section>
      </>}
      {form && <TypeForm type={form.type} onClose={() => setForm(null)} onSaved={() => { setForm(null); load() }} />}
    </>
  )
}
