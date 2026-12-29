/**
 * frontend/src/modules/hospitality/ExtraGuide.jsx
 * SETUP-EXTRAS-1 (screens 113-124): a short guided window for each optional extra in "Finish setting up".
 * Each step saves through the same service as the full settings page. Finish ticks the line on Home.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import Loading from '../../components/Loading'
import { inp, lab, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import * as hosp from '../../services/hospitality.service'
import * as hr from '../../services/hr.service'
import { getExpenseSetup, saveExpenseSettings, expError } from '../../services/expenses.service'
import { getStockSettings, saveStockSettings } from '../../services/inventory.service'
import FinishWindow from './FinishWindow'
import MediaManager from './MediaManager'
import HotelInfo from './HotelInfo'
import HotelServices from './HotelServices'
import RoomCodes from './RoomCodes'
import TableCodes from './TableCodes'

const TITLE = { online: 'Online booking', qr: 'Guest QR ordering', kitchen: 'Kitchen screen', hr: 'HR', accounting: 'Accounting', low: 'Low-stock warnings' }

const field = { ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box', fontSize: 15 }
const small = { margin: 0, fontSize: 14, color: ds.gray, lineHeight: 1.45 }
const warn = { background: '#FFF8EA', color: '#8A5300', borderRadius: 10, padding: '10px 12px', fontSize: 14 }

const Field = ({ label, children }) => <label style={{ display: 'block' }}><span style={lab}>{label}</span>{children}</label>
const Check = ({ on, set, label, sub, off }) => (
  <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, fontSize: 15, color: ds.dark, cursor: off ? 'default' : 'pointer' }}>
    <input type="checkbox" checked={!!on} disabled={off} onChange={(e) => set(e.target.checked)} style={{ width: 20, height: 20, flex: '0 0 auto' }} />
    <span>{label}{sub && <span style={{ display: 'block', fontSize: 13, color: ds.gray }}>{sub}</span>}</span>
  </label>)
const Line = ({ a, b }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderBottom: `1px solid ${ds.border}`, padding: '8px 0', fontSize: 15 }}>
    <span>{a}</span><b style={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{b}</b></div>)

/** One step: heading, body, and the Back / Next buttons. */
function Step({ phone, step, of, head, sub, children, busy, err, onBack, onNext, next = 'Next', extra, blocked }) {
  const tall = { minHeight: phone ? 52 : 44, justifyContent: 'center' }
  return (<>
    <div style={{ display: 'flex', gap: 6 }} aria-label={`Step ${step + 1} of ${of}`} role="img">
      {Array.from({ length: of }, (_, i) => <span key={i} style={{ height: 5, flex: 1, borderRadius: 9, background: i <= step ? ds.teal : ds.border }} />)}
    </div>
    <div><h3 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{head}</h3>{sub && <p style={small}>{sub}</p>}</div>
    {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
    {children}
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
      {onBack && <button type="button" style={{ ...btnG, ...tall }} disabled={busy} onClick={onBack}>Back</button>}
      <button type="button" style={{ ...disabled(btnP, busy || blocked), ...tall, flex: 1 }} disabled={busy || blocked} onClick={onNext}>{busy ? 'Saving…' : next}</button>
    </div>
    {extra}
  </>)
}

/** Shared busy / error handling. */
function useRun(message = hosp.hospError) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (fn) => {
    setBusy(true); setErr('')
    try { await fn() } catch (e) { setErr(message(e)) }
    setBusy(false)
  }
  return { busy, err, setErr, run }
}

const Branches = ({ list, id, pick }) => list.length > 1 && (
  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
    {list.map((p) => <button key={p.id} type="button" aria-pressed={p.id === id} onClick={() => pick(p.id)} style={{ ...(p.id === id ? btnP : btnG), minHeight: 44 }}>{p.name}</button>)}
  </div>)

// ───────────────────────────── online booking ─────────────────────────────
function Online({ property, phone, finish }) {
  const [step, setStep] = useState(0)
  const [on, setOn] = useState(null)
  const [f, setF] = useState(null)
  const [copied, setCopied] = useState(false)
  const { busy, err, setErr, run } = useRun()
  const fill = (o, same) => {
    setOn(o)
    setF((x) => ({ slug: o.slug || o.suggested_slug || '', description: o.description || '', bank: !!o.bank_transfer,
      hours: Math.round((o.bank_hold_minutes || 240) / 60), acct: o.bank_account_id || '', same: same ?? x?.same ?? 'ready_by_arrival' }))
  }
  useEffect(() => {
    Promise.all([hosp.getOnline(property.id), hosp.getHospSettings(property.id)])
      .then(([o, s]) => fill(o, s.same_day_online)).catch((e) => setErr(hosp.hospError(e)))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!f) return err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="booking" text="Opening…" />
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }))
  const details = { slug: f.slug.trim().toLowerCase(), description: f.description }
  const pay = [on.payments_ready && 'Online', f.bank && on.bank_ready && 'bank transfer'].filter(Boolean).join(' and ')

  if (step === 0) return (
    <Step phone={phone} step={0} of={3} head="Your booking page" sub="What guests see when they book." busy={busy} err={err}
      onNext={() => run(async () => { fill(await hosp.saveOnline(property.id, details)); setStep(1) })}>
      <Field label="Web address (…/stay/)"><input style={field} maxLength={40} value={f.slug} onChange={(e) => set('slug')(e.target.value)} /></Field>
      <Field label="About your property"><textarea style={{ ...field, padding: 10 }} rows={3} maxLength={1000} value={f.description} onChange={(e) => set('description')(e.target.value)} /></Field>
      <MediaManager property={property} canManage />
    </Step>)

  if (step === 1) return (
    <Step phone={phone} step={1} of={3} head="How guests pay" sub="The usual choices are filled in." busy={busy} err={err} onBack={() => setStep(0)}
      onNext={() => run(async () => {
        await hosp.saveHospSettings(property.id, { same_day_online: f.same })
        fill(await hosp.saveOnline(property.id, { bank_transfer: f.bank, bank_hold_minutes: (Number(f.hours) || 4) * 60, bank_account_id: f.acct || null }), f.same)
        setStep(2)
      })}>
      <Check label="Pay by bank transfer" sub="The guest sends the money and you confirm it." on={f.bank} set={set('bank')} />
      {f.bank && ((on.bank_accounts || []).length === 0
        ? <div style={warn}>This branch has no bank account yet. Add one under Bank accounts on Home, then come back.</div>
        : <>
          <Field label="Account guests pay into"><select style={field} value={f.acct} onChange={(e) => set('acct')(e.target.value)}>
            <option value="">First active bank account</option>
            {on.bank_accounts.map((a) => <option key={a.id} value={a.id}>{a.label} · {a.bank_name} {a.account_number}</option>)}</select></Field>
          <Field label="Hours to hold the room for a transfer"><input style={field} inputMode="numeric" maxLength={2} value={f.hours} onChange={(e) => set('hours')(e.target.value.replace(/\D/g, ''))} /></Field>
        </>)}
      <Field label="Bookings for today"><select style={field} value={f.same} onChange={(e) => set('same')(e.target.value)}>
        <option value="off">Not allowed</option><option value="ready_by_arrival">Only rooms that will be ready by their arrival</option><option value="always">Always allowed</option></select></Field>
    </Step>)

  return (
    <Step phone={phone} step={2} of={3} head={on.enabled ? 'Online booking is on' : 'Check and turn on'} sub={on.enabled ? 'Send this link to your guests.' : 'Nothing is public until you turn it on.'}
      busy={busy} err={err} onBack={() => setStep(1)} next={on.enabled ? 'Done' : 'Turn on online booking'}
      onNext={() => (on.enabled ? finish() : run(async () => fill(await hosp.saveOnline(property.id, { ...details, enabled: true }), f.same)))}>
      <Line a="Web address" b={`/stay/${details.slug}`} />
      <Line a="Payment" b={pay || 'None yet'} />
      {!on.enabled && !pay && <div style={warn}>Guests have no way to pay yet. Go back and turn on bank transfer, or add your Paystack keys in Integrations.</div>}
      {on.enabled && on.url && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <a href={on.url} target="_blank" rel="noreferrer" style={{ color: ds.tealDark, fontWeight: 700, wordBreak: 'break-all' }}>{on.url}</a>
          <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => navigator.clipboard?.writeText(on.url).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>)}
    </Step>)
}

// ───────────────────────────── guest QR ordering ─────────────────────────────
function Qr({ property, phone, finish }) {
  const [step, setStep] = useState(0)
  const [tried, setTried] = useState(false)
  const [childErr, setChildErr] = useState('')
  const { busy, err, run } = useRun()
  const nav = { phone, of: 3, busy, err: err || childErr, step }
  if (step === 0) return (
    <Step {...nav} head="What guests can ask for" sub="Guests can already order from your menu and ask for cleaning. Add your Wi-Fi details and any other service. Press Save on the details before you press Next." onNext={() => setStep(1)}>
      <HotelInfo property={property} setErr={setChildErr} />
      <HotelServices property={property} setErr={setChildErr} />
    </Step>)
  if (step === 1) return (
    <Step {...nav} head="Print the codes" sub="Stick each code where the guest can see it." onBack={() => setStep(0)} onNext={() => setStep(2)}>
      <RoomCodes property={property} setErr={setChildErr} />
      <TableCodes property={property} setErr={setChildErr} />
    </Step>)
  return (
    <Step {...nav} head="Try one" sub="Use your own phone." onBack={() => setStep(1)} next="Finish" blocked={!tried} onNext={() => run(finish)}>
      <p style={small}>Scan the code of one room. You should see the guest page.</p>
      <div style={warn}>Do not send an order while testing. It would reach your staff.</div>
      <Check label="I scanned a code and saw the page" on={tried} set={setTried} />
    </Step>)
}

// ───────────────────────────── kitchen screen ─────────────────────────────
function Kitchen({ property, phone, finish }) {
  const [step, setStep] = useState(0)
  const [f, setF] = useState(null)
  const [ready, setReady] = useState(false)
  const { busy, err, setErr, run } = useRun()
  useEffect(() => {
    hosp.getHospSettings(property.id).then((s) => setF({ on: s.kitchen_screen !== false, k: String(s.late_minutes_kitchen ?? 15), b: String(s.late_minutes_bar ?? 10) }))
      .catch((e) => setErr(hosp.hospError(e)))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!f) return err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="hotel" text="Opening…" />
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }))
  const mins = (v, d) => Math.min(240, Math.max(1, Math.round(Number(v) || d)))
  const none = () => run(async () => { await hosp.saveHospSettings(property.id, { kitchen_screen: false }); await finish() })
  if (step === 0) return (
    <Step phone={phone} step={0} of={2} head="Do you use a kitchen screen?" sub="Orders show there as they come in." busy={busy} err={err}
      onNext={() => run(async () => { await hosp.saveHospSettings(property.id, { kitchen_screen: true, late_minutes_kitchen: mins(f.k, 15), late_minutes_bar: mins(f.b, 10) }); setStep(1) })}
      extra={<button type="button" style={{ ...btnG, minHeight: 44, justifyContent: 'center' }} disabled={busy} onClick={none}>We do not use one</button>}>
      <Field label="Kitchen order is late after (minutes)"><input style={field} inputMode="numeric" maxLength={3} value={f.k} onChange={(e) => set('k')(e.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="Bar order is late after (minutes)"><input style={field} inputMode="numeric" maxLength={3} value={f.b} onChange={(e) => set('b')(e.target.value.replace(/\D/g, ''))} /></Field>
      <p style={small}>If nobody watches a screen, choose “We do not use one”. The front desk then just takes payment.</p>
    </Step>)
  return (
    <Step phone={phone} step={1} of={2} head="Set up the kitchen device" sub="A tablet, phone or computer." busy={busy} err={err} onBack={() => setStep(0)}
      next="Finish" blocked={!ready} onNext={() => run(finish)}>
      <ol style={{ margin: 0, paddingLeft: 22, fontSize: 15, color: ds.dark, lineHeight: 2 }}>
        <li>Open opsra.com.ng on it</li><li>Sign in with a staff login</li><li>Open Restaurant & Bar, then Kitchen & bar</li></ol>
      <Check label="The kitchen device is showing the screen" on={ready} set={setReady} />
    </Step>)
}

// ───────────────────────────── HR ─────────────────────────────
const deptBody = (d, shifts) => ({ name: d.name, head_staff_id: d.head_staff_id || null, deputy_staff_id: d.deputy_staff_id || null,
  job_titles: (d.job_titles || []).map((t) => ({ name: t.name, role_id: t.role_id || null })), areas: d.areas || [],
  shifts: shifts.map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name, start: s.start || null, end: s.end || null, start2: s.start2 || null, end2: s.end2 || null, min_staff: Number(s.min_staff) || 0 })),
  cost_group: d.cost_group || null, property_id: d.property_id || null })

function Hr({ phone, finish }) {
  const [step, setStep] = useState(0)
  const [setup, setSetup] = useState(null)
  const [ticks, setTicks] = useState({})
  const [another, setAnother] = useState('')
  const [shifts, setShifts] = useState({})
  const [where, setWhere] = useState({})
  const { busy, err, setErr, run } = useRun(hr.hrError)
  const fill = (s) => {
    setSetup(s)
    setShifts(Object.fromEntries((s.departments || []).map((d) => [d.id, (d.shifts || []).map((x) => ({ ...x }))])))
    setWhere(Object.fromEntries((s.people || []).map((p) => [p.id, p.department_id || ''])))
  }
  useEffect(() => {
    hr.getHrSetup().then((s) => {
      fill(s)
      const have = new Set((s.departments || []).map((d) => d.name.toLowerCase()))
      if (s.me?.manage && !have.size) setTicks(Object.fromEntries(s.usual_departments.map((n) => [n, true])))
    }).catch((e) => setErr(hr.hrError(e)))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!setup) return err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="hotel" text="Opening…" />
  if (!setup.me?.manage) return <p style={small}>Only the owner or an HR manager can set up HR.</p>
  const have = new Set(setup.departments.map((d) => d.name.toLowerCase()))
  const names = [...setup.departments.map((d) => d.name), ...setup.usual_departments.filter((n) => !have.has(n.toLowerCase())),
    ...Object.keys(ticks).filter((n) => !have.has(n.toLowerCase()) && !setup.usual_departments.includes(n))]
  const addName = () => { const n = another.trim(); if (n) { setTicks((t) => ({ ...t, [n]: true })); setAnother('') } }
  const edit = (id, i, k, v) => setShifts((all) => ({ ...all, [id]: all[id].map((x, j) => (j === i ? { ...x, [k]: v } : x)) }))

  if (step === 0) return (
    <Step phone={phone} step={0} of={3} head="Your departments" sub="Untick any you do not have." busy={busy} err={err}
      onNext={() => run(async () => {
        const add = names.filter((n) => !have.has(n.toLowerCase()) && ticks[n])
        if (!add.length && !have.size) throw new Error('none')
        for (const n of add) await hr.saveDepartment(null, { name: n })
        fill(await hr.getHrSetup()); setTicks({}); setStep(1)
      })}>
      <div>{names.map((n) => <Check key={n} label={n} off={have.has(n.toLowerCase())} on={have.has(n.toLowerCase()) || ticks[n]} set={(v) => setTicks((t) => ({ ...t, [n]: v }))} />)}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input style={{ ...field, flex: 1, minWidth: 0 }} aria-label="Another department" placeholder="Another department" maxLength={80} value={another} onChange={(e) => setAnother(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addName()} />
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={addName}>Add</button>
      </div>
    </Step>)

  if (step === 1) return (
    <Step phone={phone} step={1} of={3} head="Shifts" sub="The roster will use these. Leave a department empty if you like." busy={busy} err={err} onBack={() => setStep(0)}
      onNext={() => run(async () => {
        for (const d of setup.departments) {
          const now = (shifts[d.id] || []).filter((x) => x.name.trim() || x.start || x.end)
          if (JSON.stringify(now) !== JSON.stringify(d.shifts || [])) await hr.saveDepartment(d.id, deptBody(d, now))
        }
        fill(await hr.getHrSetup()); setStep(2)
      })}>
      {setup.departments.map((d) => (
        <div key={d.id} style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <b style={{ color: ds.dark }}>{d.name}</b>
          {(shifts[d.id] || []).map((x, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: phone ? '1fr 1fr' : '2fr 1.3fr 1.3fr 1fr', gap: 8 }}>
              <Field label="Shift"><input style={field} placeholder="Morning" value={x.name} onChange={(e) => edit(d.id, i, 'name', e.target.value)} /></Field>
              <Field label="From"><input style={field} type="time" value={x.start || ''} onChange={(e) => edit(d.id, i, 'start', e.target.value)} /></Field>
              <Field label="To"><input style={field} type="time" value={x.end || ''} onChange={(e) => edit(d.id, i, 'end', e.target.value)} /></Field>
              <Field label="At least"><input style={field} inputMode="numeric" value={x.min_staff ?? 1} onChange={(e) => edit(d.id, i, 'min_staff', e.target.value.replace(/\D/g, ''))} /></Field>
            </div>))}
          <button type="button" style={{ ...btnG, minHeight: 44, alignSelf: 'flex-start' }} onClick={() => setShifts((all) => ({ ...all, [d.id]: [...(all[d.id] || []), { name: '', start: '', end: '', min_staff: 1 }] }))}>Add a shift</button>
        </div>))}
    </Step>)

  return (
    <Step phone={phone} step={2} of={3} head="Put your staff in" sub="These are the people you already have. No new logins are made here." busy={busy} err={err} onBack={() => setStep(1)}
      next="Finish" onNext={() => run(async () => {
        for (const p of setup.people) if ((where[p.id] || '') !== (p.department_id || '')) await hr.updateStaff(p.id, { department_id: where[p.id] || null })
        await finish()
      })}>
      {!setup.people.length && <p style={small}>No staff yet. Add them under HR, Staff.</p>}
      {setup.people.map((p) => (
        <Field key={p.id} label={p.name}><select style={field} value={where[p.id] || ''} onChange={(e) => setWhere((w) => ({ ...w, [p.id]: e.target.value }))}>
          <option value="">Not set</option>{setup.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>))}
    </Step>)
}

// ───────────────────────────── accounting ─────────────────────────────
function Accounting({ phone, finish }) {
  const [step, setStep] = useState(0)
  const [setup, setSetup] = useState(null)
  const [s, setS] = useState(null)
  const [roles, setRoles] = useState([])
  const { busy, err, setErr, run } = useRun(expError)
  useEffect(() => {
    getExpenseSetup().then((r) => { setSetup(r); setS({ ...r.settings }); setRoles(r.roles.filter((x) => x.record).map((x) => x.id)) }).catch((e) => setErr(expError(e)))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="hotel" text="Opening…" />
  if (!setup.me?.settings) return <p style={small}>Only the owner can set these.</p>
  const set = (k) => (v) => setS((x) => ({ ...x, [k]: v }))
  const num = (v) => Number(String(v ?? '').replace(/[^\d.]/g, '')) || 0
  const save = () => saveExpenseSettings({
    approval_on: s.approval_on, approval_above: num(s.approval_above), approver: s.approver, till_cash_on: s.till_cash_on,
    petty_cash_on: s.petty_cash_on, receipt_required_on: s.receipt_required_on, receipt_above: num(s.receipt_above), record_role_ids: roles,
    petty_float: num(s.petty_float), petty_warn_below: num(s.petty_warn_below), petty_keeper_id: s.petty_keeper_id || null,
    bank_accounts: s.bank_accounts, day_ends_hour: Number(s.day_ends_hour || 0),
    bill_approval_on: s.bill_approval_on, bill_remind_days: s.bill_remind_days, bill_remind_to: s.bill_remind_to,
  })
  const amount = (k, label) => <Field label={label}><input style={field} inputMode="decimal" value={s[k] ?? ''} onChange={(e) => set(k)(e.target.value.replace(/[^\d.]/g, ''))} /></Field>

  if (step === 0) return (
    <Step phone={phone} step={0} of={3} head="Spending" sub="Who records money spent." busy={busy} err={err} onNext={() => run(async () => { await save(); setStep(1) })}>
      <div>{setup.roles.map((r) => <Check key={r.id} label={r.name} off={r.always} sub={r.always ? 'Can always record' : ''} on={r.always || roles.includes(r.id)}
        set={(v) => setRoles((x) => (v ? [...x, r.id] : x.filter((i) => i !== r.id)))} />)}</div>
      <Check label="Staff can pay from the till" on={s.till_cash_on} set={set('till_cash_on')} />
      <Check label="Ask for a receipt photo above an amount" on={s.receipt_required_on} set={set('receipt_required_on')} />
      {s.receipt_required_on && amount('receipt_above', 'Above (₦)')}
    </Step>)
  if (step === 1) return (
    <Step phone={phone} step={1} of={3} head="Approval and day end" sub="When an expense needs a yes." busy={busy} err={err} onBack={() => setStep(0)} onNext={() => run(async () => { await save(); setStep(2) })}>
      <Check label="Expenses need approval above an amount" on={s.approval_on} set={set('approval_on')} />
      {s.approval_on && <>{amount('approval_above', 'Above (₦)')}
        <Field label="Who approves"><select style={field} value={s.approver} onChange={(e) => set('approver')(e.target.value)}>
          <option value="owner_manager">Owner or manager</option><option value="owner">Owner only</option></select></Field></>}
      <Field label="A day ends at"><select style={field} value={s.day_ends_hour || 0} onChange={(e) => set('day_ends_hour')(Number(e.target.value))}>
        {Array.from({ length: 13 }, (_, h) => <option key={h} value={h}>{h === 0 ? '12 midnight' : h === 12 ? '12 noon' : `${h}:00am`}</option>)}</select></Field>
    </Step>)
  return (
    <Step phone={phone} step={2} of={3} head="Petty cash and bills" sub="Skip what you do not use." busy={busy} err={err} onBack={() => setStep(1)}
      next="Finish" onNext={() => run(async () => { await save(); await finish() })}>
      <Check label="We keep a petty cash box" on={s.petty_cash_on} set={set('petty_cash_on')} />
      {s.petty_cash_on && <>{amount('petty_float', 'Usual amount (₦)')}
        <Field label="Who looks after it"><select style={field} value={s.petty_keeper_id || ''} onChange={(e) => set('petty_keeper_id')(e.target.value)}>
          <option value="">Not set</option>{(setup.staff || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field></>}
      <Field label="Remind before a bill is due"><select style={field} value={s.bill_remind_days} onChange={(e) => set('bill_remind_days')(Number(e.target.value))}>
        {[...new Set([0, 1, 3, 5, 7, 14, s.bill_remind_days])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 0 ? 'On the day' : `${n} day${n === 1 ? '' : 's'} before`}</option>)}</select></Field>
      <Check label="Large bills need approval before payment" off={!s.approval_on} sub={s.approval_on ? '' : 'Turn on expense approval first.'} on={s.approval_on && s.bill_approval_on} set={set('bill_approval_on')} />
    </Step>)
}

// ───────────────────────────── low-stock warnings ─────────────────────────────
const UNIT = { pcs: 'pieces', g: 'grams', ml: 'millilitres' }

function Low({ property, phone, finish }) {
  const [step, setStep] = useState(0)
  const [groups, setGroups] = useState(null)
  const [alerts, setAlerts] = useState(true)
  const [typed, setTyped] = useState({})
  const [items, setItems] = useState([])
  const [own, setOwn] = useState({})
  const [all, setAll] = useState(false)
  const { busy, err, setErr, run } = useRun()
  useEffect(() => {
    Promise.all([hosp.getStockLevels(property.id), getStockSettings(), hosp.getStockItems(property.id)]).then(([lv, st, list]) => {
      const g = (lv.kinds || []).flatMap((k) => k.groups.map((x) => ({ ...x, id: `${k.key}:${x.unit}`, kind: k.key, label: k.label })))
      setGroups(g); setAlerts(st.low_stock_alerts !== false)
      setTyped(Object.fromEntries(g.map((x) => [x.id, x.level == null ? '' : String(x.level)])))
      const rows = (Array.isArray(list) ? list : list.items || []).filter((i) => !i.archived)
      setItems(rows); setOwn(Object.fromEntries(rows.map((i) => [i.product_id, i.low_at == null ? '' : String(i.low_at)])))
    }).catch((e) => setErr(hosp.hospError(e)))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!groups) return err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="hotel" text="Opening…" />
  const box = (value, set, label) => <input style={field} aria-label={label} inputMode="numeric" maxLength={9} placeholder="No warning" value={value} onChange={(e) => set(e.target.value.replace(/\D/g, ''))} />

  if (step === 0) return (
    <Step phone={phone} step={0} of={2} head="One number for each kind" sub="Warn me when an item is down to this number." busy={busy} err={err}
      onNext={() => run(async () => {
        for (const g of groups) {
          if (typed[g.id] !== (g.level == null ? '' : String(g.level))) await hosp.setStockLevel(property.id, { scope: 'kind', key: g.kind, unit: g.unit, level: typed[g.id] === '' ? null : typed[g.id], level_unit: g.unit })
        }
        await saveStockSettings({ low_stock_alerts: alerts })
        setStep(1)
      })}>
      {!groups.length && <p style={small}>There is no stock here yet. Add stock first.</p>}
      {groups.map((g) => <Field key={g.id} label={`${g.label} (${UNIT[g.unit] || g.unit})`}>{box(typed[g.id] || '', (v) => setTyped((t) => ({ ...t, [g.id]: v })), g.label)}</Field>)}
      <Check label="Send low-stock warnings" on={alerts} set={setAlerts} />
    </Step>)

  const shown = all ? items : items.slice(0, 8)
  return (
    <Step phone={phone} step={1} of={2} head="Items that need another number" sub="Leave the rest empty." busy={busy} err={err} onBack={() => setStep(0)}
      next="Finish" onNext={() => run(async () => {
        for (const i of items) {
          const v = own[i.product_id] ?? ''
          if (v !== (i.low_at == null ? '' : String(i.low_at))) await hosp.setItemsLowLevel({ product_ids: [i.product_id], level: v === '' ? null : v, level_unit: i.unit })
        }
        await finish()
      })}>
      {shown.map((i) => <Field key={i.product_id} label={`${i.label} · ${i.on_hand_label} in stock (${UNIT[i.unit] || i.unit})`}>{box(own[i.product_id] || '', (v) => setOwn((o) => ({ ...o, [i.product_id]: v })), i.label)}</Field>)}
      {items.length > shown.length && <button type="button" style={{ ...btnG, minHeight: 44, alignSelf: 'flex-start' }} onClick={() => setAll(true)}>Show all {items.length} items</button>}
    </Step>)
}

const FLOWS = { online: Online, qr: Qr, kitchen: Kitchen, hr: Hr, accounting: Accounting, low: Low }

export default function ExtraGuide({ item, properties, phone, onClose }) {
  const Flow = FLOWS[item.key]
  const [pid, setPid] = useState(String(item.branch || properties[0]?.id || ''))
  const property = properties.find((p) => String(p.id) === pid) || properties[0]
  const perBranch = ['online', 'qr', 'kitchen', 'low'].includes(item.key)
  const finish = async () => {
    if (item.key !== 'online') await hosp.markFinishExtra(item.key)
    onClose()
  }
  if (!Flow || !property) return null
  return (
    <FinishWindow title={TITLE[item.key]} sub={perBranch && properties.length > 1 ? property.name : ''} phone={phone} onClose={onClose}>
      {perBranch && <Branches list={properties.map((p) => ({ ...p, id: String(p.id) }))} id={String(property.id)} pick={setPid} />}
      <Flow key={perBranch ? property.id : item.key} property={property} phone={phone} finish={finish} />
    </FinishWindow>
  )
}
