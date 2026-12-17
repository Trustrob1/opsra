/** ACCOUNTS-3 — Repeating expenses: rent, salaries, subscriptions. On each due day an expense is made and waits for approval. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Check, Pause, Play, Plus, Repeat, Square } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { useRegions } from '../invoices/useRegions'
import { listRecurring, saveRecurring, recurringAction, expError } from '../../services/expenses.service'
import { Panel, Field, ErrorBox, Note, Choices } from './accountsUi'
import { money, shortDay, cleanAmount, withCommas } from './accountsMoney'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const REPEATS = [{ key: 'weekly', label: 'Weekly' }, { key: 'monthly', label: 'Monthly' }, { key: 'yearly', label: 'Yearly' }]
const STATUS = { on: ['On', '#E8F8EE', '#136C33'], paused: ['Paused', '#FFF3E0', '#9A4D00'], stopped: ['Stopped', '#EEF0F4', '#5B6270'] }
const cut = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const COLS = 'minmax(0,1.8fr) minmax(0,1.2fr) 110px minmax(0,.9fr) 110px 80px 150px'

const Status = ({ status }) => {
  const [text, bg, color] = STATUS[status] || STATUS.stopped
  return <span style={{ display: 'inline-block', background: bg, color, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700 }}>{text}</span>
}

function RuleForm({ setup, isMobile, rule, onClose, onSaved }) {
  const regions = useRegions()
  const live = setup.categories.filter((c) => c.is_active)
  const [f, setF] = useState(() => ({
    description: rule?.description || '', paid_to: rule?.paid_to || '', amount: rule ? String(rule.amount) : '', category_id: rule?.category_id || '',
    department: rule?.department || '', paid_from: rule?.paid_from || '', region: rule?.region || '', repeats: rule?.repeats || 'monthly',
    day_of_week: rule?.day_of_week ?? 0, day_of_month: rule?.day_of_month ?? 1, month_of_year: rule?.month_of_year ?? 1,
    starts_on: rule?.starts_on || setup.today, ends_on: rule?.ends_on || '',
  }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }))
  const val = (k) => (e) => set(k)(e.target.value)
  const needsRegion = regions.length > 0 && f.paid_from === 'till_cash'
  const missing = !Number(f.amount) ? 'Enter the amount.' : !f.description.trim() ? 'Say what it is for.' : !f.category_id ? 'Choose a category.'
    : needsRegion && !f.region ? 'Choose the region of the till.' : f.ends_on && f.ends_on < f.starts_on ? 'The end date is before the start date.' : ''

  const save = () => {
    setBusy(true); setErr('')
    saveRecurring({
      description: f.description.trim(), paid_to: f.paid_to.trim() || undefined, amount: f.amount, category_id: f.category_id,
      department: f.department || undefined, paid_from: f.paid_from || undefined, region: needsRegion ? f.region : undefined,
      repeats: f.repeats, day_of_week: f.repeats === 'weekly' ? Number(f.day_of_week) : undefined,
      day_of_month: f.repeats === 'weekly' ? undefined : Number(f.day_of_month), month_of_year: f.repeats === 'yearly' ? Number(f.month_of_year) : undefined,
      starts_on: f.starts_on, ends_on: f.ends_on || undefined,
    }, rule?.id).then(onSaved).catch((e) => { setErr(expError(e)); setBusy(false) })
  }
  const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }
  const options = [...setup.paid_from, { key: '', label: 'Not set' }]

  return (
    <Panel title={rule ? 'Edit repeating expense' : 'New repeating expense'} onClose={onClose} isMobile={isMobile} footer={
      <>
        <button type="button" style={btnG} onClick={onClose}>Cancel</button>
        <button type="button" style={{ ...disabled(btnP, busy || !!missing), flex: 1 }} disabled={busy || !!missing} onClick={save}><Check size={16} />{busy ? 'Saving…' : 'Save'}</button>
      </>
    }>
      <ErrorBox>{err}</ErrorBox>
      <Field label="What for"><input autoFocus style={inp} maxLength={200} value={f.description} onChange={val('description')} /></Field>
      <div style={two}>
        <Field label="Paid to"><input style={inp} maxLength={120} value={f.paid_to} onChange={val('paid_to')} /></Field>
        <Field label="Amount (₦)"><input inputMode="decimal" style={inp} value={withCommas(f.amount)} onChange={(e) => set('amount')(cleanAmount(e.target.value))} /></Field>
        <Field label="Category">
          <select style={inp} value={f.category_id} onChange={(e) => { const c = live.find((x) => x.id === e.target.value); setF((x) => ({ ...x, category_id: e.target.value, department: c?.department || x.department })) }}>
            <option value="">Choose</option>{live.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Department">
          <select style={inp} value={f.department} onChange={val('department')}><option value="">Choose</option>{setup.departments.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        </Field>
      </div>
      <Choices label="Paid from" options={options} value={f.paid_from} onChange={(v) => setF((x) => ({ ...x, paid_from: v, region: '' }))} />
      {needsRegion && (
        <Field label="Region of the till">
          <select style={inp} value={f.region} onChange={val('region')}><option value="">Choose</option>{regions.map((r) => <option key={r} value={r}>{r}</option>)}</select>
        </Field>
      )}
      <Choices label="Repeats" options={REPEATS} value={f.repeats} onChange={set('repeats')} />
      <div style={two}>
        {f.repeats === 'weekly' && (
          <Field label="On"><select style={inp} value={f.day_of_week} onChange={val('day_of_week')}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
        )}
        {f.repeats === 'yearly' && (
          <Field label="Month"><select style={inp} value={f.month_of_year} onChange={val('month_of_year')}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></Field>
        )}
        {f.repeats !== 'weekly' && (
          <Field label="On day"><select style={inp} value={f.day_of_month} onChange={val('day_of_month')}>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></Field>
        )}
        <Field label="Starts"><input type="date" style={inp} value={f.starts_on} onChange={(e) => e.target.value && set('starts_on')(e.target.value)} /></Field>
        <Field label="Ends (optional)"><input type="date" style={inp} value={f.ends_on} onChange={val('ends_on')} /></Field>
      </div>
      {f.repeats === 'monthly' && Number(f.day_of_month) > 28 && <Note>In months that are shorter, it falls on the last day of the month.</Note>}
      <Note icon={Repeat}>On each due day an expense is created for you and managers are told. It waits for approval like any other expense.</Note>
      {missing && <div style={{ fontSize: 13, color: ds.gray }}>{missing}</div>}
    </Panel>
  )
}

export default function RecurringView({ setup, isMobile, segment, switcher, onCount }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [form, setForm] = useState(null)                // null | {} for new | rule to edit
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(() => {
    listRecurring().then((r) => { setData(r); setErr(''); onCount?.(r.counts?.on ?? 0) }).catch((e) => setErr(expError(e, 'Could not load repeating expenses. Please refresh.')))
  }, [onCount])
  useEffect(() => { load() }, [load])

  const act = (rule, action) => {
    if (action === 'stop' && !window.confirm(`Stop "${rule.description}" for good? It will not make any more expenses.`)) return
    setBusy(rule.id); setErr('')
    recurringAction(rule.id, action).then(() => { setNote(''); load() }).catch((e) => setErr(expError(e))).finally(() => setBusy(''))
  }
  const manage = !!data?.can?.manage
  const items = data?.items || []

  const buttons = (r) => r.status === 'stopped' || !manage ? null : (
    <span style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
      <button type="button" style={{ ...btnG, minHeight: 34, padding: '0 10px', fontSize: 13 }} disabled={busy === r.id} onClick={() => setForm(r)}>Edit</button>
      {r.status === 'on'
        ? <button type="button" aria-label="Pause" title="Pause" style={{ ...btnG, minHeight: 34, padding: '0 8px' }} disabled={busy === r.id} onClick={() => act(r, 'pause')}><Pause size={15} /></button>
        : <button type="button" aria-label="Resume" title="Resume" style={{ ...btnG, minHeight: 34, padding: '0 8px' }} disabled={busy === r.id} onClick={() => act(r, 'resume')}><Play size={15} /></button>}
      <button type="button" aria-label="Stop" title="Stop for good" style={{ ...btnG, minHeight: 34, padding: '0 8px' }} disabled={busy === r.id} onClick={() => act(r, 'stop')}><Square size={15} /></button>
    </span>
  )

  return (
    <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 14px', borderBottom: `1px solid ${ds.border}` }}>
        {segment}{switcher}
        <span style={{ flex: 1 }} />
        {manage && !isMobile && <button type="button" style={btnP} onClick={() => setForm({})}><Plus size={16} />New repeating expense</button>}
      </div>
      <div style={{ padding: '10px 14px', fontSize: 13.5, color: ds.gray, borderBottom: `1px solid ${ds.border}` }}>
        On each due day an expense is created for you and managers are told. It waits for approval like any other expense.
      </div>
      {note && <div role="status" style={{ padding: '10px 14px', fontWeight: 600 }}>{note}</div>}
      {err && <div style={{ padding: 14 }}><ErrorBox>{err}</ErrorBox></div>}
      {!data && !err && <div style={{ padding: 24, color: ds.gray }}><Loading list /></div>}
      {data && items.length === 0 && (
        <div style={{ padding: '36px 16px', textAlign: 'center', color: ds.gray, fontSize: 14.5 }}>
          Nothing repeats yet. Add rent, salaries or subscriptions here so they are never forgotten.
        </div>
      )}

      {!isMobile && items.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 860 }}>
            <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 14px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' }}>
              <div>What and who was paid</div><div>Repeats</div><div>Next due</div><div>Paid from</div><div style={{ textAlign: 'right' }}>Amount</div><div>Status</div><div />
            </div>
            {items.map((r) => (
              <div key={r.id} style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '0 14px', minHeight: 54, borderBottom: '1px solid #EEF0F4', fontSize: 13.5, opacity: r.status === 'stopped' ? 0.6 : 1 }}>
                <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, ...cut }}>{r.description}</span><span style={{ display: 'block', fontSize: 12.5, color: ds.gray, ...cut }}>{[r.paid_to, r.category].filter(Boolean).join(' · ')}</span></span>
                <span style={cut}>{r.label}</span>
                <span>{r.next_due ? shortDay(r.next_due) : '—'}</span>
                <span style={cut}>{r.paid_from_label}</span>
                <b style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{money(r.amount)}</b>
                <span><Status status={r.status} /></span>
                {buttons(r) || <span />}
              </div>
            ))}
          </div>
        </div>
      )}

      {isMobile && items.map((r) => (
        <div key={r.id} style={{ display: 'grid', gap: 6, padding: '12px 14px', borderBottom: '1px solid #EEF0F4', opacity: r.status === 'stopped' ? 0.6 : 1 }}>
          <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><b style={{ fontSize: 14.5, minWidth: 0 }}>{r.description}</b><b style={{ fontSize: 14.5, whiteSpace: 'nowrap' }}>{money(r.amount)}</b></span>
          <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
            <span style={{ fontSize: 12.5, color: ds.gray }}>{r.label}{r.next_due ? ` · next ${shortDay(r.next_due)}` : ''}</span><Status status={r.status} />
          </span>
          {buttons(r)}
        </div>
      ))}

      {manage && isMobile && (
        <div style={{ padding: 12 }}><button type="button" style={{ ...btnP, width: '100%', minHeight: 48 }} onClick={() => setForm({})}><Plus size={18} />New repeating expense</button></div>
      )}

      {form && <RuleForm setup={setup} isMobile={isMobile} rule={form.id ? form : null} onClose={() => setForm(null)}
        onSaved={() => { setForm(null); setNote('Saved. Expenses are made on the due days.'); load() }} />}
    </div>
  )
}
