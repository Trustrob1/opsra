/**
 * frontend/src/modules/hospitality/HousekeepingModule.jsx
 * HOSP-4a — Housekeeping: the room board (dirty, being cleaned, to inspect, clean, out of service), the phone-friendly
 * cleaning checklist, supervisor approval, and damaged / missing / needs-repair reports.
 * Cleaners start, tick and finish a room (on a phone: CleanerPhone.jsx); front desk marks rooms dirty; supervisors and managers approve, send back,
 * mark clean, take a room out of sale and resolve reports. The server decides; the buttons just follow it.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readScreen, writeScreen } from '../../utils/screenCache'   // SCREEN-SPEED-1
import { Settings, Boxes, BedDouble, Wrench, Wine } from 'lucide-react'
import { pill } from './tabPill'
import { MinibarTab } from './MinibarTab'
import { useHotelHas } from '../../utils/hotelPlan'   // PLAN-HOTEL-1
import ProblemsTab from './ProblemsTab'
import { Segmented } from './toolbarUi'
import { bar } from './toolbarStyles'
import { KINDS } from './hkLogic'
import { ds } from '../../utils/ds'
import { NavSections } from '../../components/navSections'   // NAV-3
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import SupplyLines from './SupplyLines'
import { CleanerRooms, CleanerJob } from './CleanerPhone'
import StayoverDecline from './StayoverDecline'
import StayoverSetup from './StayoverSetup'
import { jobOf, JOB_WORD, canDecline, stayText } from './stayoverLogic'
import { MinibarAsks } from './MinibarCheck'
import SupervisorBoard from './SupervisorBoard'
import GuestRequests from './GuestRequests'
import usePending from './usePending'
import SetupShell from './SetupShell'
import { Badge as PendingBadge } from './PendingBadge'
import {
  getOverview, getProperties, getHousekeeping, markRoomDirty, startCleaning, tickChecklist, finishCleaning,
  approveRoom, sendRoomBack, markRoomClean, returnToService, getHkStaff, assignRoom, getSupplies, createSupply, receiveSupply, updateStockItem, archiveStockItem, reportIssue, hospError, hospErrorField, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'

const STATUS = {
  dirty: ['Needs cleaning', '#C47A00', '#FFF3CC'], cleaning: ['Being cleaned', '#2467E3', '#DCE8FF'],
  inspect: ['To inspect', '#6B46C1', '#EDE4FF'], clean: ['Clean', '#2F9E5B', '#CDEFD8'], out_of_service: ['Out of service', '#9B2C2C', '#FADADA'],
}
const FILTERS = [['all', 'All'], ['mine', 'My rooms'], ['dirty', 'Needs cleaning'], ['cleaning', 'Being cleaned'], ['inspect', 'To inspect'], ['clean', 'Clean'], ['out_of_service', 'Out of service']]
const tap = { minHeight: 46 }

// HK-CLEAN-1: one person's rooms - arriving guests first, rooms already finished and waiting for a check last
const RANK = { cleaning: 0, dirty: 1, inspect: 2 }
const mineOf = (units, meId) => (units || [])
  .filter((u) => u.task && u.task.assigned_to === meId && ['dirty', 'cleaning', 'inspect'].includes(u.hk_status))
  .sort((a, b) => (Number(a.hk_status === 'inspect') - Number(b.hk_status === 'inspect'))
    || (Number(b.arrival_today) - Number(a.arrival_today))
    || ((RANK[a.hk_status] ?? 9) - (RANK[b.hk_status] ?? 9))
    || String(a.number).localeCompare(String(b.number), undefined, { numeric: true }))

function Badge({ s }) {
  const [label, fg, bg] = STATUS[s] || [s, ds.dark, '#eee']
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 12.5, padding: '3px 10px', borderRadius: 999, whiteSpace: 'nowrap' }}>{label}</span>
}

function IssueForm({ unit, canSign, onDone, onCancel, setErr }) {
  const [f, setF] = useState({ kind: 'damaged', title: '', details: '', blocks_room: false, back_on: addDays(isoToday(), 1) })
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    setBusy(true); setErr(''); setField('')
    try {
      await reportIssue(unit.id, { kind: f.kind, title: f.title.trim(), details: f.details.trim() || null, blocks_room: !!f.blocks_room, back_on: f.blocks_room ? f.back_on : null })
      onDone()
    } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || '') } finally { setBusy(false) }
  }
  return (
    <div style={{ marginTop: 10, display: 'grid', gap: 10 }}>
      <div><label style={lab} htmlFor={`is-k-${unit.id}`}>What kind of problem</label>
        <select id={`is-k-${unit.id}`} style={{ ...inp, ...tap }} value={f.kind} onChange={(e) => set('kind', e.target.value)}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <div><label style={lab} htmlFor={`is-t-${unit.id}`}>What is wrong</label>
        <input id={`is-t-${unit.id}`} style={{ ...inp, ...tap, ...(field === 'title' ? { borderColor: '#C53030' } : {}) }} maxLength={120} placeholder="e.g. TV remote missing, tap leaking" value={f.title} onChange={(e) => set('title', e.target.value)} /></div>
      <div><label style={lab} htmlFor={`is-d-${unit.id}`}>More detail (optional)</label>
        <input id={`is-d-${unit.id}`} style={{ ...inp, ...tap }} maxLength={1000} value={f.details} onChange={(e) => set('details', e.target.value)} /></div>
      {canSign && (
        <>
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, color: ds.dark }}><input type="checkbox" checked={f.blocks_room} onChange={(e) => set('blocks_room', e.target.checked)} />Take this room out of sale</label>
          {f.blocks_room && <div><label style={lab} htmlFor={`is-b-${unit.id}`}>Expected back in sale on</label>
            <input id={`is-b-${unit.id}`} style={{ ...inp, ...tap, ...(field === 'back_on' ? { borderColor: '#C53030' } : {}) }} type="date" min={addDays(isoToday(), 1)} value={f.back_on} onChange={(e) => set('back_on', e.target.value)} /></div>}
        </>)}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.title.trim())} disabled={busy || !f.title.trim()} onClick={save}>{busy ? 'Saving…' : 'Report problem'}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onCancel}>Back</button>
      </div>
    </div>
  )
}

function RoomCard({ unit, perms, reload, setErr, setup, staff, meId }) {
  const { canFront, canClean, canSign } = perms
  const [mode, setMode] = useState('')   // '' | checklist | report | back
  const [note, setNote] = useState('')
  const used = unit.task?.supplies || []   // recorded the first time, if the room was sent back
  const [supplies, setSupplies] = useState(() => (used.length ? [] : setup?.defaults || []).map((x) => ({ product_id: x.product_id, variant: x.variant || '', quantity: String(x.quantity), label: x.label })))
  const [busy, setBusy] = useState(false)
  const [declining, setDeclining] = useState(false)      // STAYOVER-1
  const hkOpen = useHotelHas('hotel_housekeeping')       // PLAN-HOTEL-1: without it a room is simply marked clean
  const t = unit.task
  const run = async (fn, after) => {
    setBusy(true); setErr('')
    try { await fn(); if (after) after(); reload() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const done = t ? t.checklist.filter((x) => x.done).length : 0
  const total = t ? t.checklist.length : 0
  const open = mode === 'checklist' || (unit.hk_status === 'cleaning' && mode === '')

  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div>
          <strong style={{ fontSize: 18, color: ds.dark }}>{unit.number}</strong>
          <span style={{ color: ds.gray, fontSize: 13.5 }}> · {unit.type_name}</span>
        </div>
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>{jobOf(unit) && <span style={{ background: jobOf(unit) === 'stayover' ? '#FFF3CC' : '#E8EFFD', color: jobOf(unit) === 'stayover' ? '#855200' : '#1B43B8', fontWeight: 700, fontSize: 12.5, padding: '3px 10px', borderRadius: 999 }}>{JOB_WORD[jobOf(unit)]}</span>}<Badge s={unit.hk_status} /></span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, fontSize: 13, color: ds.gray }}>
        {unit.arrival_today && <span style={{ color: '#9A4B00', fontWeight: 700 }}>Guest arriving today</span>}
        {unit.occupied && <span>{stayText(unit) || 'Guest in room'}{unit.due_out_today ? ' (leaving today)' : ''}</span>}
        {unit.short_stays_today > 0 && <span style={{ color: '#1F54B8', fontWeight: 700 }}>{unit.short_stays_today} short stay{unit.short_stays_today === 1 ? '' : 's'} today</span>}
        {unit.declined_today && <span>Guest declined service today</span>}
        {unit.open_issues > 0 && <span style={{ color: '#9B2C2C' }}>{unit.open_issues} open problem{unit.open_issues === 1 ? '' : 's'}</span>}
        {t?.assigned_name && <span style={{ color: t.assigned_to === meId ? '#1F6F43' : ds.gray, fontWeight: t.assigned_to === meId ? 700 : 400 }}>{t.assigned_to === meId ? 'Assigned to you' : `Assigned to ${t.assigned_name}`}</span>}
        {t?.cleaner && t.cleaner !== t.assigned_name && <span>Cleaning: {t.cleaner}</span>}
        {t?.note && <span>{t.note}</span>}
      </div>

      {hkOpen && canSign && (t ? ['open', 'cleaning'].includes(t.status) : unit.hk_status === 'dirty') && mode === '' && staff.length > 0 && (
        <div style={{ marginTop: 10, maxWidth: 280 }}>
          <label style={lab} htmlFor={`as-${unit.id}`}>Assign to</label>
          <select id={`as-${unit.id}`} style={{ ...inp, ...tap }} disabled={busy} value={t?.assigned_to || ''}
            onChange={(e) => run(() => assignRoom(unit.id, e.target.value || null))}>
            <option value="">Nobody yet</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </div>)}

      {unit.hk_status === 'dirty' && canClean && mode === '' && canDecline(unit) && (
        <div style={{ marginTop: 10 }}><button type="button" style={{ ...btnG, ...tap }} disabled={busy} onClick={() => setDeclining(true)}>Guest declined service</button></div>)}
      {declining && <StayoverDecline unit={unit} onClose={() => setDeclining(false)} onDone={() => { setDeclining(false); reload() }} />}

      {hkOpen && unit.hk_status === 'dirty' && canClean && mode === '' && (
        <div style={{ marginTop: 10 }}>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy || !t?.assigned_to)} disabled={busy || !t?.assigned_to}
            onClick={() => run(() => startCleaning(unit.id), () => setMode('checklist'))}>Start cleaning</button>
          {!t?.assigned_to && <div style={{ fontSize: 13, color: ds.gray, marginTop: 6 }}>{canSign ? 'Pick who will clean this room first.' : 'Ask a supervisor to assign this room first.'}</div>}
        </div>)}

      {unit.hk_status === 'cleaning' && t && open && (
        <div style={{ marginTop: 10 }}>
          <div style={{ ...lab, marginBottom: 6 }}>Checklist · {done} of {total}</div>
          {t.checklist.map((x, i) => (
            <label key={x.label} style={{ display: 'flex', gap: 12, alignItems: 'center', minHeight: 48, borderTop: `1px solid ${ds.border}`, color: ds.dark, fontSize: 15, cursor: canClean ? 'pointer' : 'default' }}>
              <input type="checkbox" style={{ width: 22, height: 22 }} disabled={!canClean || busy} checked={!!x.done}
                onChange={(e) => run(() => tickChecklist(unit.id, i, e.target.checked))} />{x.label}
            </label>))}
          {canClean && (
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              {setup?.location_id && (
                <div style={{ marginTop: 4 }}>
                  <div style={{ ...lab, marginBottom: 6 }}>Supplies used · from {setup.location_name}</div>
                  {used.length > 0 && <div style={{ color: ds.gray, fontSize: 13.5, marginBottom: 8 }}>Already recorded: {used.map((l) => `${l.quantity} × ${l.label || 'Item'}`).join(', ')}. Add only what you use now.</div>}
                  <SupplyLines lines={supplies} options={setup.items || []} onChange={setSupplies} disabled={busy} />
                </div>)}
              <input aria-label="Note (optional)" style={{ ...inp, ...tap }} maxLength={300} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={disabled({ ...btnP, ...tap }, busy || done < total)} disabled={busy || done < total} onClick={() => run(() => finishCleaning(unit.id, note.trim(), (setup?.location_id ? supplies : []).filter((s) => Number(s.quantity) > 0).map((s) => ({ product_id: s.product_id, variant: s.variant || '', quantity: Number(s.quantity) }))), () => { setNote(''); setMode('') })}>Finish room</button>
                {done < total && <span style={{ alignSelf: 'center', color: ds.gray, fontSize: 13.5 }}>Tick every item to finish.</span>}
              </div>
            </div>)}
        </div>)}

      {unit.hk_status === 'inspect' && (
        <div style={{ marginTop: 10 }}>
          {canSign ? (
            mode === 'back' ? (
              <div style={{ display: 'grid', gap: 8 }}>
                <label style={lab} htmlFor={`bk-${unit.id}`}>What still needs doing</label>
                <input id={`bk-${unit.id}`} style={{ ...inp, ...tap }} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" style={disabled({ ...btnP, ...tap }, busy || note.trim().length < 3)} disabled={busy || note.trim().length < 3} onClick={() => run(() => sendRoomBack(unit.id, note.trim()), () => { setNote(''); setMode('') })}>Send back</button>
                  <button type="button" style={{ ...btnG, ...tap }} onClick={() => setMode('')}>Cancel</button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={() => run(() => approveRoom(unit.id))}>Approve — room is clean</button>
                <button type="button" style={{ ...btnG, ...tap }} onClick={() => { setMode('back'); setNote('') }}>Send back</button>
              </div>)
          ) : <span style={{ color: ds.gray, fontSize: 14 }}>Waiting for a supervisor to check it.</span>}
        </div>)}

      {mode === 'report' && <IssueForm unit={unit} canSign={canSign} setErr={setErr} onCancel={() => setMode('')} onDone={() => { setMode(''); reload() }} />}

      {unit.hk_status === 'out_of_service' && (
        <div style={{ marginTop: 10 }}>
          {canSign ? (
            mode === 'back' ? (
              <div style={{ display: 'grid', gap: 8 }}>
                <label style={lab} htmlFor={`rts-${unit.id}`}>What was done (optional)</label>
                <input id={`rts-${unit.id}`} style={{ ...inp, ...tap }} maxLength={300} placeholder="e.g. Remote replaced" value={note} onChange={(e) => setNote(e.target.value)} />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={() => run(() => returnToService(unit.id, note.trim()), () => { setNote(''); setMode('') })}>Put room back in service</button>
                  <button type="button" style={{ ...btnG, ...tap }} onClick={() => setMode('')}>Cancel</button>
                </div>
              </div>
            ) : <button type="button" style={{ ...btnP, ...tap }} onClick={() => { setMode('back'); setNote('') }}>Return to service</button>
          ) : <span style={{ color: ds.gray, fontSize: 14 }}>A supervisor puts this room back in service once it is fixed.</span>}
        </div>)}

      {mode !== 'report' && unit.hk_status !== 'out_of_service' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {canClean && <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setMode('report')}>Report a problem</button>}
          {canFront && unit.hk_status === 'clean' && !unit.occupied && <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={busy} onClick={() => run(() => markRoomDirty(unit.id))}>Mark as dirty</button>}
          {canFront && unit.hk_status === 'clean' && unit.occupied && <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={busy} onClick={() => run(() => markRoomDirty(unit.id))}>Needs cleaning now</button>}
          {canSign && ['dirty', 'cleaning', 'inspect'].includes(unit.hk_status) && <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={busy} onClick={() => run(() => markRoomClean(unit.id, 'Marked clean by a supervisor'))}>Mark clean</button>}
        </div>)}
    </div>
  )
}

function SuppliesTab({ property, setErr, onChanged }) {
  const [data, setData] = useState(null)
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')
  const [cost, setCost] = useState('')
  const [addFor, setAddFor] = useState('')
  const [addQty, setAddQty] = useState('')
  const [addCost, setAddCost] = useState('')
  const [editId, setEditId] = useState('')
  const [editName, setEditName] = useState('')
  const [confirmId, setConfirmId] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(() => { getSupplies(property.id).then(setData).catch((e) => setErr(hospError(e))) }, [property.id, setErr])
  useEffect(() => { load() }, [load])
  const num = (v) => v.replace(/[^0-9]/g, '').slice(0, 6)
  const money = (v) => { const s = v.replace(/[^0-9.]/g, ''); const [a, ...r] = s.split('.'); return r.length ? `${a}.${r.join('')}` : s }
  const run = async (fn, done) => {
    setBusy(true); setErr(''); setMsg('')
    try { await fn(); done(); load(); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  if (!data) return <div style={{ color: ds.gray }}><Loading list /></div>
  if (!data.location_id) return <div style={card}><p style={{ margin: 0, color: ds.dark }}>Choose where cleaning supplies are kept first: Home › Setup › Hotel settings › Housekeeping › Cleaning supplies come from.</p></div>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ color: ds.gray, fontSize: 14 }}>Kept at {data.location_name}. These items are not for sale; they never show on the till, website or WhatsApp orders.</div>
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      <div style={{ ...card, padding: 14 }}>
        <div style={{ ...lab, marginBottom: 8 }}>New supply item</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          <div style={{ flex: 2, minWidth: 180 }}><label style={lab} htmlFor="sp-name">Name</label>
            <input id="sp-name" style={{ ...inp, ...tap }} maxLength={80} placeholder="e.g. Bath soap, Bath towel" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div style={{ width: 150 }}><label style={lab} htmlFor="sp-qty">Starting stock</label>
            <input id="sp-qty" inputMode="numeric" style={{ ...inp, ...tap }} placeholder="0" value={qty} onChange={(e) => setQty(num(e.target.value))} /></div>
          <div style={{ width: 150 }}><label style={lab} htmlFor="sp-cost">Cost each (₦)</label>
            <input id="sp-cost" inputMode="decimal" style={{ ...inp, ...tap }} placeholder="optional" value={cost} onChange={(e) => setCost(money(e.target.value))} /></div>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy || !name.trim())} disabled={busy || !name.trim()}
            onClick={() => run(() => createSupply(property.id, { name: name.trim(), quantity: qty ? Number(qty) : 0, ...(cost ? { unit_cost: cost } : {}) }), () => { setMsg(`${name.trim()} added.`); setName(''); setQty(''); setCost('') })}>Add item</button>
        </div>
      </div>
      {data.items.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>No supply items yet.</p> : data.items.map((i) => (
        <div key={i.product_id} style={{ ...card, padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <strong style={{ color: ds.dark }}>{i.label}</strong>
            <span style={{ color: ds.gray }}>{typeof i.on_hand === 'number' ? `${i.on_hand} in stock` : ''}</span>
          </div>
          {addFor === i.product_id ? (
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'end' }}>
              <div style={{ width: 150 }}><label style={lab} htmlFor={`rc-${i.product_id}`}>How many received</label>
                <input id={`rc-${i.product_id}`} inputMode="numeric" style={{ ...inp, ...tap }} value={addQty} onChange={(e) => setAddQty(num(e.target.value))} /></div>
              <div style={{ width: 150 }}><label style={lab} htmlFor={`rcost-${i.product_id}`}>Cost each (₦)</label>
                <input id={`rcost-${i.product_id}`} inputMode="decimal" style={{ ...inp, ...tap }} placeholder="optional" value={addCost} onChange={(e) => setAddCost(money(e.target.value))} /></div>
              <button type="button" style={disabled({ ...btnP, ...tap }, busy || !Number(addQty))} disabled={busy || !Number(addQty)}
                onClick={() => run(() => receiveSupply(property.id, { product_id: i.product_id, quantity: Number(addQty), ...(addCost ? { unit_cost: addCost } : {}) }), () => { setMsg(`Added ${addQty} to ${i.label}.`); setAddFor(''); setAddQty(''); setAddCost('') })}>Add stock</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setAddFor('')}>Cancel</button>
            </div>
          ) : editId === i.product_id ? (
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'end' }}>
              <div style={{ flex: 2, minWidth: 180 }}><label style={lab} htmlFor={`en-${i.product_id}`}>Name</label>
                <input id={`en-${i.product_id}`} style={{ ...inp, ...tap }} maxLength={80} value={editName} onChange={(e) => setEditName(e.target.value)} /></div>
              <button type="button" style={disabled({ ...btnP, ...tap }, busy || !editName.trim())} disabled={busy || !editName.trim()}
                onClick={() => run(() => updateStockItem(i.product_id, { name: editName.trim() }), () => { setMsg('Saved.'); setEditId('') })}>Save</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setEditId('')}>Cancel</button>
            </div>
          ) : confirmId === i.product_id ? (
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ color: ds.dark, fontSize: 14 }}>Archive {i.label}? Its stock records are kept, and you can restore it later.</span>
              <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy}
                onClick={() => run(() => archiveStockItem(i.product_id), () => { setMsg(`${i.label} archived.`); setConfirmId('') })}>Archive</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setConfirmId('')}>Keep</button>
            </div>
          ) : (
            <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setAddFor(i.product_id); setAddQty(''); setAddCost('') }}>Add stock</button>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setEditId(i.product_id); setEditName(i.label) }}>Edit</button>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setConfirmId(i.product_id)}>Archive</button>
            </div>)}
        </div>))}
    </div>
  )
}

export default function HousekeepingModule() {
  const isMobile = useIsMobile()
  const pad = { padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }
  const [home] = useState(() => readScreen('hotel-home'))   // SCREEN-SPEED-1
  const [overview, setOverview] = useState(home?.overview ?? null)
  const [properties, setProperties] = useState(home?.properties ?? [])
  const [propertyId, setPropertyId] = useState(home?.properties?.[0]?.id || '')
  const [tab, setTab] = useState('rooms')
  const [setup, setSetup] = useState(false)       // UI-REDESIGN-3: the supply list is set up once, so it lives behind Setup
  const [setupTab, setSetupTab] = useState('')      // STAYOVER-2: Setup has Stay-over cleaning (managers) and Cleaning supplies
  const hkOpen = useHotelHas('hotel_housekeeping')   // PLAN-HOTEL-1
  const counts = usePending(propertyId, ['hk_requests', 'minibar_asks'])
  const [filter, setFilter] = useState('all')
  const [board, setBoard] = useState(() => (home?.properties?.[0] ? readScreen(`hk-board:${home.properties[0].id}:${isoToday()}`) : null))
  const [staff, setStaff] = useState([])
  const [err, setErr] = useState('')
  const [slot, setSlot] = useState(null)         // HK-VIEW-2 / MB-UI-1: each tab puts its search and main button in the toolbar
  const [view, setView] = useState('')           // HK-CLEAN-1 (phone): '' = this person's usual screen, 'mine', 'all'
  const [jobId, setJobId] = useState('')         // HK-CLEAN-1 (phone): the one room being worked on
  const [flash, setFlash] = useState('')

  useEffect(() => {
    Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p); setPropertyId((cur) => (p.some((x) => x.id === cur) ? cur : p[0]?.id || '')); if (p.length) writeScreen('hotel-home', { overview: o, properties: p }) }).catch((e) => setErr(hospError(e)))
  }, [])
  const reload = useCallback(() => {
    if (!propertyId) return
    getHousekeeping(propertyId).then((b) => { setBoard(b); setErr(''); writeScreen(`hk-board:${propertyId}:${isoToday()}`, b) }).catch((e) => setErr(hospError(e)))
  }, [propertyId])
  useEffect(() => { reload() }, [reload])
  useEffect(() => {                        // others change rooms all day: read the board again quietly
    if (!propertyId) return undefined
    let alive = true
    const t = setInterval(() => { if (document.visibilityState === 'visible') getHousekeeping(propertyId).then((b) => { if (alive) setBoard(b) }).catch(() => {}) }, 20000)
    return () => { alive = false; clearInterval(t) }
  }, [propertyId])
  const canAssign = !!overview && (!!overview.can_manage || useAuthStore.getState().hasPermission('hk_supervisor'))
  useEffect(() => { if (canAssign && hkOpen) getHkStaff().then(setStaff).catch(() => setStaff([])) }, [canAssign, hkOpen])

  if (!overview) return <div style={{ ...pad, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>

  const has = (k) => useAuthStore.getState().hasPermission(k)
  const canManage = !!overview.can_manage
  const canFront = canManage || has('front_desk')
  const perms = { canFront, canClean: canFront || has('housekeeping') || has('hk_supervisor'), canSign: canManage || has('hk_supervisor') }
  const openCount = (board?.units || []).reduce((n, u) => n + (u.open_issues || 0), 0)
  const meId = useAuthStore.getState().user?.id || null
  const units = (board?.units || []).filter((u) => filter === 'all' || (filter === 'mine' ? u.task?.assigned_to === meId : u.hk_status === filter))

  // HK-CLEAN-1: someone who only cleans works from a phone. Supervisors and front desk keep their screens, with
  // "My rooms" on their phone when a room is theirs.
  const cleanerOnly = perms.canClean && !perms.canSign && !perms.canFront
  const mine = mineOf(board?.units, meId)
  const showMine = isMobile && (view === 'mine' || (view === '' && cleanerOnly))
  const doneToday = (board?.cleaners || []).find((c) => c.id === meId)?.done || 0
  const toDo = mine.filter((u) => u.hk_status !== 'inspect').length

  if (cleanerOnly && !isMobile) {
    return (
      <div style={pad}>
        <h1 style={{ margin: '0 0 12px', fontSize: 22, color: ds.dark }}>Housekeeping</h1>
        <div style={{ ...card, padding: 20, maxWidth: 520 }}>
          <strong style={{ color: ds.dark }}>Open Opsra on your phone to clean rooms</strong>
          <p style={{ margin: '8px 0 0', color: ds.gray }}>Your rooms, their checklists and Finish room are on the phone screen. Sign in there with the same account.</p>
        </div>
      </div>
    )
  }
  const job = isMobile && jobId ? (board?.units || []).find((u) => u.id === jobId && u.task?.assigned_to === meId) : null
  if (job) {
    return (
      <div style={pad}>
        <CleanerJob key={job.id} unit={job} setup={board.supplies} property={property} canSign={perms.canSign} reload={reload}
          onBack={() => setJobId('')} onDone={(n) => { setJobId(''); setFlash(`Room ${n} finished.`) }} />
      </div>
    )
  }

  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px 12px', flexWrap: 'wrap', marginBottom: isMobile ? 12 : 16 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>Housekeeping</h1>
        <span style={{ color: ds.gray, fontSize: 14 }}>{niceDay(isoToday())} · {property.name}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {properties.length > 1 && (
            <select aria-label="Property" value={propertyId} onChange={(e) => { setPropertyId(e.target.value); setBoard(null) }} style={{ minHeight: 40, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 12px', fontSize: 14 }}>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
          {perms.canSign && !setup && (
            <button type="button" aria-label="Setup" title="Setup" style={{ ...btnG, width: 40, height: 40, padding: 0, justifyContent: 'center' }} onClick={() => { setSetup(true); setErr('') }}><Settings size={18} aria-hidden="true" /></button>)}
        </span>
      </div>
      {setup && perms.canSign ? (
        <>
          {err && <div style={errBox} role="alert">{err}</div>}
          <SetupShell backLabel="Housekeeping" groups={[['Housekeeping', [...(canManage ? [['stayover', 'Stay-over cleaning', BedDouble]] : []), ['supplies', 'Cleaning supplies', Boxes]]]]}
            active={setupTab || (canManage ? 'stayover' : 'supplies')} onPick={(id) => { setSetupTab(id); setErr('') }} onBack={() => { setSetup(false); setSetupTab('') }}>
            {(setupTab || (canManage ? 'stayover' : 'supplies')) === 'stayover' && canManage && <StayoverSetup key={property.id} property={property} canManage={canManage} setErr={setErr} />}
            {(setupTab || (canManage ? 'stayover' : 'supplies')) === 'supplies' && <SuppliesTab key={property.id} property={property} setErr={setErr} onChanged={reload} />}
          </SetupShell>
        </>
      ) : (
      <>
      {err && <div style={errBox} role="alert">{err}</div>}
      {perms.canClean && <div style={{ marginBottom: 16 }}><GuestRequests property={property} scope="housekeeping" setErr={setErr} onChanged={reload} signal={counts.hk_requests} /></div>}

      {perms.canClean && hkOpen && <MinibarAsks key={`asks-${property.id}`} property={property} setErr={setErr} signal={counts.minibar_asks} />}

      {/* MB-UI-1: the tabs sit in one toolbar and stay put; Problems and Mini-bar are lists inside the same card */}
      <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, marginBottom: tab === 'rooms' ? 14 : 0 }}>
        <NavSections value={tab} onChange={setTab} groups={[{ items: [
          { key: 'rooms', label: 'Rooms', icon: BedDouble, n: (counts.hk_requests || 0) + (counts.minibar_asks || 0) },
          { key: 'issues', label: 'Problems', icon: Wrench, n: openCount },
          { key: 'minibar', label: 'Mini-bar', icon: Wine, show: !!(perms.canClean && hkOpen) },
        ] }]} />
        <div style={{ ...bar(isMobile), ...(tab === 'rooms' ? { borderBottom: 0 } : {}), ...(!isMobile && tab === 'rooms' ? { padding: 0 } : {}) }}>
          {isMobile && <Segmented tabs label="Housekeeping" grow={isMobile} value={tab} onChange={setTab} items={[
            ['rooms', 'Rooms', <PendingBadge key="n" n={(counts.hk_requests || 0) + (counts.minibar_asks || 0)} />],
            ['issues', 'Problems', openCount > 0 && <span key="n" aria-label={`${openCount} open`} style={{ background: '#C53030', color: '#fff', borderRadius: 999, fontSize: 12, fontWeight: 700, minWidth: 20, height: 20, padding: '0 6px', marginLeft: 6, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{openCount}</span>],
            ...(perms.canClean && hkOpen ? [['minibar', 'Mini-bar']] : [])]} />}
          <div ref={setSlot} style={{ display: showMine && tab === 'rooms' ? 'none' : 'flex', flex: isMobile ? '1 1 100%' : '1 1 260px', minWidth: 0, gap: 10, alignItems: 'center' }} />
        </div>
        {tab === 'minibar' && perms.canClean && hkOpen && <MinibarTab key={property.id} property={property} canManage={canManage} toolSlot={slot} />}
        {tab === 'issues' && <ProblemsTab key={property.id} property={property} units={board?.units || []} canSign={perms.canSign} canReport={perms.canClean} onChanged={reload} toolSlot={slot} />}
      </div>

      {tab === 'rooms' && board && isMobile && (cleanerOnly || mine.length > 0 || view === 'mine') && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          {[['mine', `My rooms (${mine.length})`], ['all', 'All rooms']].map(([k, v]) => (
            <button key={k} type="button" aria-pressed={showMine === (k === 'mine')} style={{ ...pill(showMine === (k === 'mine')), flex: 1, minHeight: 44 }}
              onClick={() => { setView(k); setFlash('') }}>{v}</button>))}
        </div>)}

      {tab === 'rooms' && (!board ? <div style={{ color: ds.gray }}><Loading list /></div> : showMine ? (
        <>
          {flash && <div role="status" style={{ background: '#E3F5E9', color: '#1F6F43', borderRadius: 12, padding: '10px 14px', fontSize: 14, marginBottom: 12 }}>{flash}</div>}
          {(doneToday > 0 || toDo > 0) && <div style={{ color: ds.gray, fontSize: 14, marginBottom: 10 }}>{doneToday} of {doneToday + toDo} done today</div>}
          <CleanerRooms units={mine} onOpen={(id) => { setJobId(id); setFlash('') }} reload={reload} setErr={setErr} />
        </>
      ) : perms.canSign && hkOpen ? (
        <SupervisorBoard key={property.id} board={board} staff={staff} isMobile={isMobile} slot={slot} reload={reload} setErr={setErr} err={err}
          renderRoom={(u) => <RoomCard key={`${u.id}-${u.hk_status}-${u.task?.status || ''}`} unit={u} perms={perms} reload={reload} setErr={setErr} setup={board.supplies} staff={staff} meId={meId} />} />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            {FILTERS.map(([k, v]) => (
              <button key={k} type="button" aria-pressed={filter === k} style={{ ...pill(filter === k) }} onClick={() => setFilter(k)}>
                {v}{k === 'mine' ? ` (${board.units.filter((u) => u.task?.assigned_to === meId).length})` : k !== 'all' ? ` (${board.counts[k] || 0})` : ''}</button>))}
          </div>
          {units.length === 0 && <p style={{ color: ds.gray }}>No rooms in this view.</p>}
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(340px, 1fr))', gap: 12 }}>
            {units.map((u) => <RoomCard key={`${u.id}-${u.hk_status}-${u.task?.status || ''}`} unit={u} perms={perms} reload={reload} setErr={setErr} setup={board.supplies} staff={staff} meId={meId} />)}
          </div>
        </>))}
      </>
      )}
    </div>
  )
}
