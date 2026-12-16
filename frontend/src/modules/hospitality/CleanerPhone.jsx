/**
 * frontend/src/modules/hospitality/CleanerPhone.jsx
 * HK-CLEAN-1 — the cleaner's phone screens: "My rooms" (arriving guests first) and one room at a time with its
 * checklist, supplies used, Finish room and Report a problem. Phones only; the server decides what is allowed.
 */
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import SupplyLines from './SupplyLines'
import StayoverDecline from './StayoverDecline'
import { jobOf, canDecline, stayText, cleanerGroups } from './stayoverLogic'
import { startCleaning, tickChecklist, finishCleaning, reportIssue, getIssues, hospError, hospErrorField, addDays, isoToday } from '../../services/hospitality.service'

const BIG = { minHeight: 52, fontSize: 17, justifyContent: 'center', width: '100%' }
const KINDS = [['damaged', 'Damaged'], ['missing', 'Missing'], ['maintenance', 'Needs repair']]

const sentBack = (u) => (u.task?.status === 'cleaning' && u.task?.note?.startsWith('Sent back: ') ? u.task.note.slice(11) : '')

function chipFor(u) {
  if (sentBack(u)) return ['Sent back', '#8A4B00', '#FFF1D1']
  if (u.hk_status === 'cleaning') return ['Being cleaned', '#1B43B8', '#DCE8FF']
  if (u.hk_status === 'inspect') return ['Waiting for check', '#553C9A', '#EDE4FF']
  if (jobOf(u) === 'stayover') return ['Stay-over', '#855200', '#FFF3CC']
  if (jobOf(u) === 'checkout') return ['Check-out', '#1B43B8', '#E8EFFD']
  return [u.occupied && !u.due_out_today ? 'Stayover' : 'Needs cleaning', '#855200', '#FFF3CC']
}

function Chip({ u }) {
  const [label, fg, bg] = chipFor(u)
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 13, padding: '4px 10px', borderRadius: 999, whiteSpace: 'nowrap' }}>{label}</span>
}

export function CleanerRooms({ units, onOpen, reload, setErr }) {
  const [busy, setBusy] = useState('')
  const [declining, setDeclining] = useState(null)
  const start = async (u) => {
    setBusy(u.id); setErr('')
    try { await startCleaning(u.id); reload(); onOpen(u.id) } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  if (units.length === 0) {
    return <div style={{ ...card, padding: 20, color: ds.gray }}>No rooms for you right now. When a supervisor gives you one, it shows here.</div>
  }
  const room = (u) => {
        const t = u.task
        const done = t.checklist.filter((x) => x.done).length
        const info = [
          u.arrival_today && <strong key="a" style={{ color: '#855200' }}>Guest arriving today</strong>,
          u.occupied && <span key="o">{stayText(u) || 'Guest in room'}{u.due_out_today ? ' (leaving today)' : ''}</span>,
          u.hk_status === 'cleaning' && !sentBack(u) && <span key="c">{done} of {t.checklist.length} ticked</span>,
          sentBack(u) && <span key="s">{sentBack(u)}</span>,
        ].filter(Boolean)
        const going = u.hk_status === 'cleaning'
        return (
          <div key={u.id} style={{ ...card, padding: 14, display: 'grid', gap: 10, ...(going ? { border: `2px solid ${ds.teal}` } : {}) }}>
            <button type="button" onClick={() => onOpen(u.id)} aria-label={`Open room ${u.number}`}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, minHeight: 44, border: 'none', background: 'transparent', padding: 0, textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm }}>
              <span><strong style={{ fontSize: 21, color: ds.dark }}>{u.number}</strong> <span style={{ color: ds.gray, fontSize: 14 }}>{u.type_name}</span></span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Chip u={u} /><ChevronRight size={18} color={ds.gray} aria-hidden="true" /></span>
            </button>
            {info.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', fontSize: 14, color: ds.gray }}>{info}</div>}
            {u.hk_status === 'dirty' && (
              <div style={{ display: 'flex', gap: 8 }}>
                {canDecline(u) && <button type="button" style={{ ...btnG, ...BIG, width: 'auto', flex: 1 }} disabled={!!busy} onClick={() => setDeclining(u)}>Guest declined</button>}
                <button type="button" style={disabled({ ...btnG, ...BIG, ...(canDecline(u) ? { width: 'auto', flex: 1 } : {}) }, busy === u.id)} disabled={!!busy} onClick={() => start(u)}>Start cleaning</button>
              </div>)}
            {going && <button type="button" style={{ ...btnP, ...BIG }} onClick={() => onOpen(u.id)}>{sentBack(u) ? 'Redo and finish' : 'Continue cleaning'}</button>}
          </div>)
  }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {cleanerGroups(units).map(([title, list]) => (
        <section key={title || 'all'} aria-label={title || 'Rooms'} style={{ display: 'grid', gap: 12 }}>
          {title && <h2 style={{ margin: '4px 0 0', fontSize: 15, color: ds.gray }}>{title} ({list.length})</h2>}
          {list.map(room)}
        </section>))}
      {declining && <StayoverDecline unit={declining} onClose={() => setDeclining(null)} onDone={() => { setDeclining(null); reload() }} />}
    </div>
  )
}

function Head({ title, sub, onBack }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
      <button type="button" aria-label="Back" onClick={onBack} style={{ ...btnG, width: 46, height: 46, padding: 0, justifyContent: 'center', flex: 'none' }}><ChevronLeft size={22} aria-hidden="true" /></button>
      <div><h1 style={{ margin: 0, fontSize: 21, color: ds.dark }}>{title}</h1>{sub && <div style={{ color: ds.gray, fontSize: 13.5 }}>{sub}</div>}</div>
    </div>
  )
}

// stays above the app's bottom bar, so the main button is always under the thumb
function Foot({ children }) {
  return (
    <div style={{ position: 'fixed', left: 0, right: 0, bottom: 'calc(69px + env(safe-area-inset-bottom))', background: '#fff', borderTop: `1px solid ${ds.border}`, padding: '10px 16px', display: 'grid', gap: 6, zIndex: 40 }}>
      {children}
    </div>
  )
}

function Report({ unit, canSign, onBack, onSent }) {
  const [f, setF] = useState({ kind: 'maintenance', title: '', details: '', blocks_room: false, back_on: addDays(isoToday(), 1) })
  const [field, setField] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const bad = (k) => (field === k ? { borderColor: '#C53030' } : {})
  const send = async () => {
    setBusy(true); setErr(''); setField('')
    try {
      await reportIssue(unit.id, { kind: f.kind, title: f.title.trim(), details: f.details.trim() || null, blocks_room: !!f.blocks_room, back_on: f.blocks_room ? f.back_on : null })
      onSent()
    } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || ''); setBusy(false) }
  }
  return (
    <div style={{ paddingBottom: 90 }}>
      <Head title="Report a problem" sub={`Room ${unit.number}`} onBack={onBack} />
      <div style={{ display: 'grid', gap: 14 }}>
        <div>
          <div style={{ ...lab, marginBottom: 6 }}>What kind of problem?</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {KINDS.map(([k, v]) => (
              <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => set('kind', k)}
                style={{ ...btnG, flex: 1, minHeight: 48, padding: '0 6px', justifyContent: 'center', ...(f.kind === k ? { background: '#E0EAFF', borderColor: ds.teal, color: '#1B43B8' } : {}) }}>{v}</button>))}
          </div>
        </div>
        <div><label style={lab} htmlFor="rp-title">What is wrong</label>
          <input id="rp-title" style={{ ...inp, minHeight: 48, ...bad('title') }} maxLength={120} placeholder="e.g. Bathroom tap is leaking" value={f.title} onChange={(e) => set('title', e.target.value)} /></div>
        <div><label style={lab} htmlFor="rp-more">More detail (optional)</label>
          <textarea id="rp-more" rows={3} style={{ ...inp, resize: 'vertical' }} maxLength={1000} value={f.details} onChange={(e) => set('details', e.target.value)} /></div>
        {canSign && (
          <>
            <label style={{ display: 'flex', gap: 12, alignItems: 'center', minHeight: 44, color: ds.dark }}><input type="checkbox" style={{ width: 22, height: 22 }} checked={f.blocks_room} onChange={(e) => set('blocks_room', e.target.checked)} />Take this room out of sale</label>
            {f.blocks_room && <div><label style={lab} htmlFor="rp-back">Expected back in sale on</label>
              <input id="rp-back" type="date" style={{ ...inp, minHeight: 48, ...bad('back_on') }} min={addDays(isoToday(), 1)} value={f.back_on} onChange={(e) => set('back_on', e.target.value)} /></div>}
          </>)}
        {err && <div style={errBox} role="alert">{err}</div>}
      </div>
      <Foot><button type="button" style={disabled({ ...btnP, ...BIG }, busy || !f.title.trim())} disabled={busy || !f.title.trim()} onClick={send}>{busy ? 'Sending…' : 'Send report'}</button></Foot>
    </div>
  )
}

export function CleanerJob({ unit, setup, property, canSign, reload, onBack, onDone }) {
  const t = unit.task
  const used = t?.supplies || []          // recorded the first time, if the room was sent back
  const [supplies, setSupplies] = useState(() => (used.length ? [] : setup?.defaults || []).map((x) => ({ product_id: x.product_id, variant: x.variant || '', quantity: String(x.quantity), label: x.label })))
  const [changing, setChanging] = useState(false)
  const [note, setNote] = useState('')
  const [report, setReport] = useState(false)
  const [issues, setIssues] = useState([])
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ticked, setTicked] = useState({})   // shows a tick at once, before the server answers

  useEffect(() => { window.scrollTo(0, 0) }, [report])
  useEffect(() => {
    if (!unit.open_issues) return
    getIssues(property.id, 'open').then((rows) => setIssues(rows.filter((i) => i.unit_id === unit.id))).catch(() => {})
  }, [property.id, unit.id, unit.open_issues])

  if (report) return <Report unit={unit} canSign={canSign} onBack={() => setReport(false)} onSent={() => { setReport(false); setSent(true); reload() }} />

  const list = (t?.checklist || []).map((x, i) => ({ ...x, done: ticked[i] ?? x.done }))
  const done = list.filter((x) => x.done).length
  const cleaning = unit.hk_status === 'cleaning'
  const why = sentBack(unit)

  const start = async () => {
    setBusy(true); setErr('')
    try { await startCleaning(unit.id); reload() } catch (e) { setErr(hospError(e)); reload() } finally { setBusy(false) }
  }
  const tick = async (i, v) => {
    setErr(''); setTicked((m) => ({ ...m, [i]: v }))
    try { await tickChecklist(unit.id, i, v); reload() } catch (e) { setErr(hospError(e)); setTicked((m) => ({ ...m, [i]: !v })) }
  }
  const finish = async () => {
    setBusy(true); setErr('')
    const lines = (setup?.location_id ? supplies : []).filter((s) => Number(s.quantity) > 0)
      .map((s) => ({ product_id: s.product_id, variant: s.variant || '', quantity: Number(s.quantity) }))
    try { await finishCleaning(unit.id, note.trim(), lines); reload(); onDone(unit.number) }
    catch (e) { setErr(hospError(e)); setBusy(false) }
  }
  const summary = supplies.filter((s) => Number(s.quantity) > 0).map((s) => `${s.quantity} × ${s.label || 'Item'}`).join(', ')

  return (
    <div style={{ paddingBottom: 150 }}>
      <Head title={`Room ${unit.number}`} sub={unit.arrival_today ? 'Guest arriving today' : unit.type_name} onBack={onBack} />
      <div style={{ display: 'grid', gap: 12 }}>
        {sent && <div role="status" style={{ background: '#E3F5E9', color: '#1F6F43', borderRadius: 12, padding: '10px 14px', fontSize: 14 }}>Problem reported.</div>}
        {why && (
          <div style={{ background: '#FFF1D1', border: '1px solid #EBCF8C', color: '#5E3C00', borderRadius: 12, padding: '12px 14px', fontSize: 15 }}>
            <strong>Sent back by your supervisor</strong><div style={{ marginTop: 2 }}>{why}</div>
          </div>)}
        {unit.open_issues > 0 && (
          <div style={{ background: '#FBE3E3', color: '#7F1414', borderRadius: 12, padding: '10px 14px', fontSize: 14 }}>
            <strong>Problem here:</strong> {issues.length ? issues.map((i) => i.title).join(', ') : `${unit.open_issues} open`}
          </div>)}
        {t?.note && !why && <div style={{ color: ds.gray, fontSize: 14 }}>{t.note}</div>}
        {unit.hk_status === 'dirty' && <div style={{ ...card, padding: 16, color: ds.gray }}>Press Start cleaning when you get to the room. The checklist opens then.</div>}
        {unit.hk_status === 'inspect' && <div style={{ ...card, padding: 16, color: ds.dark }}>Finished. Waiting for a supervisor to check it.</div>}
        {cleaning && (
          <>
            <div style={{ ...card, padding: '10px 14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 6 }}><strong style={{ color: ds.dark }}>Checklist</strong><span style={{ color: ds.gray }}>{done} of {list.length}</span></div>
              {list.map((x, i) => (
                <label key={x.label} style={{ display: 'flex', gap: 14, alignItems: 'center', minHeight: 50, borderTop: `1px solid ${ds.border}`, fontSize: 15.5, color: x.done ? ds.gray : ds.dark, fontWeight: x.done ? 400 : 600 }}>
                  <input type="checkbox" style={{ width: 24, height: 24, flex: 'none' }} checked={!!x.done} disabled={busy} onChange={(e) => tick(i, e.target.checked)} />{x.label}
                </label>))}
            </div>
            {setup?.location_id && (
              <div style={{ ...card, padding: '12px 14px', display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div><strong style={{ color: ds.dark }}>Supplies used</strong>
                    {!changing && <div style={{ color: ds.gray, fontSize: 13.5 }}>{summary || 'Nothing added'}</div>}</div>
                  <button type="button" style={{ ...btnG, minHeight: 44, flex: 'none' }} onClick={() => setChanging((v) => !v)}>{changing ? 'Done' : 'Change'}</button>
                </div>
                {used.length > 0 && <div style={{ color: ds.gray, fontSize: 13.5 }}>Already recorded: {used.map((l) => `${l.quantity} × ${l.label || 'Item'}`).join(', ')}. Add only what you use now.</div>}
                {changing && <SupplyLines lines={supplies} options={setup.items || []} onChange={setSupplies} disabled={busy} />}
              </div>)}
            <input aria-label="Note (optional)" style={{ ...inp, minHeight: 48 }} maxLength={300} placeholder="Note for your supervisor (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          </>)}
      </div>
      <Foot>
        {err && <div style={{ ...errBox, margin: 0 }} role="alert">{err}</div>}
        {unit.hk_status === 'dirty' && <button type="button" style={disabled({ ...btnP, ...BIG }, busy)} disabled={busy} onClick={start}>Start cleaning</button>}
        {cleaning && <button type="button" style={disabled({ ...btnP, ...BIG }, busy || done < list.length)} disabled={busy || done < list.length} onClick={finish}>{busy ? 'Saving…' : done < list.length ? `Tick ${list.length - done} more to finish` : 'Finish room'}</button>}
        <button type="button" style={{ ...btnG, border: 'none', color: '#9B1C1C', justifyContent: 'center', minHeight: 40 }} onClick={() => { setReport(true); setSent(false) }}>Report a problem</button>
      </Foot>
    </div>
  )
}
