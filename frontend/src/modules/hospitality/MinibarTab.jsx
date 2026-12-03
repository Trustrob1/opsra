/**
 * frontend/src/modules/hospitality/MinibarTab.jsx
 * HOSP-7a - Housekeeping > Mini-bar. Managers set the list (what each room holds, and the price). Cleaners and front desk restock a room
 * (the drinks leave the bar's stock) and check it (what is missing goes on the checked-in guest's bill).
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, naira } from '../inventory/stockUi'
import {
  getMinibar, saveMinibarItem, removeMinibarItem, getMinibarRooms, getMinibarUnbilled, restockMinibar, checkMinibar, hospError, toKobo, toNaira,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const money = (k) => naira(toNaira(k))
const digits = (v) => String(v).replace(/[^0-9]/g, '')
const when = (v) => { const t = new Date(v); return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }

function SetupCard({ property, setup, onChanged, setErr }) {
  const [f, setF] = useState({ product_id: '', par: '2', price: '' })
  const [edit, setEdit] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (fn, done) => { setBusy(true); setErr(''); try { await fn(); if (done) done(); onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const save = (pid, par, price) => run(() => saveMinibarItem(property.id, { product_id: pid, par: Number(par), price_kobo: toKobo(price) }), () => { setEdit(''); setF({ product_id: '', par: '2', price: '' }) })
  const ok = f.product_id && Number(f.par) >= 1 && Number(f.price) > 0
  return (
    <div style={{ ...card, display: 'grid', gap: 10 }}>
      <div style={lab}>What every mini-bar holds</div>
      {!setup.bar_set && <div style={{ color: '#9A4B00', fontSize: 14 }}>Choose the bar's stock place in Hotel &amp; Shortlets › Settings first, so restocking can take drinks out of the bar.</div>}
      {setup.items.length === 0 && <div style={{ color: ds.gray, fontSize: 14 }}>Nothing yet. Add the drinks and snacks every room should have.</div>}
      {setup.items.map((i) => (
        <div key={i.product_id} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', borderTop: `1px solid ${ds.border}`, paddingTop: 8 }}>
          {edit === i.product_id ? (
            <EditRow item={i} busy={busy} onSave={(par, price) => save(i.product_id, par, price)} onCancel={() => setEdit('')} />
          ) : (
            <>
              <span style={{ color: ds.dark }}><b>{i.label}</b> · {i.par} per room · guest pays {money(i.price_kobo)}{i.in_bar !== null && i.in_bar !== undefined && <span style={{ color: ds.gray }}> · {i.in_bar} in the bar</span>}</span>
              <span style={{ display: 'flex', gap: 6 }}>
                <button type="button" style={{ ...btnG, minHeight: 38 }} onClick={() => setEdit(i.product_id)}>Edit</button>
                <button type="button" style={disabled({ ...btnG, minHeight: 38 }, busy)} disabled={busy} onClick={() => run(() => removeMinibarItem(property.id, i.product_id))}>Remove</button></span>
            </>)}
        </div>))}
      {setup.options.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
          <div style={{ flex: 2, minWidth: 170 }}><label style={lab} htmlFor="mb-item">Add an item</label>
            <select id="mb-item" style={{ ...inp, ...tap }} value={f.product_id} onChange={(e) => setF({ ...f, product_id: e.target.value })}>
              <option value="">Choose from your bar stock…</option>{setup.options.map((o) => <option key={o.product_id} value={o.product_id}>{o.label}</option>)}</select></div>
          <div style={{ width: 100 }}><label style={lab} htmlFor="mb-par">Per room</label>
            <input id="mb-par" inputMode="numeric" style={{ ...inp, ...tap }} value={f.par} onChange={(e) => setF({ ...f, par: digits(e.target.value) })} /></div>
          <div style={{ width: 130 }}><label style={lab} htmlFor="mb-price">Guest pays (₦)</label>
            <input id="mb-price" inputMode="decimal" style={{ ...inp, ...tap }} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^0-9.]/g, '') })} /></div>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy || !ok)} disabled={busy || !ok} onClick={() => save(f.product_id, f.par, f.price)}>Add</button>
        </div>)}
      {setup.options.length === 0 && setup.items.length > 0 && <div style={{ color: ds.gray, fontSize: 13 }}>Only drinks and snacks counted in pieces can go in a mini-bar. Add more on Restaurant &amp; Bar › Stock.</div>}
    </div>
  )
}

function EditRow({ item, busy, onSave, onCancel }) {
  const [par, setPar] = useState(String(item.par))
  const [price, setPrice] = useState(String(toNaira(item.price_kobo)))
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
      <b style={{ color: ds.dark, alignSelf: 'center' }}>{item.label}</b>
      <div style={{ width: 90 }}><label style={lab} htmlFor={`ep-${item.product_id}`}>Per room</label><input id={`ep-${item.product_id}`} inputMode="numeric" style={{ ...inp, ...tap }} value={par} onChange={(e) => setPar(digits(e.target.value))} /></div>
      <div style={{ width: 120 }}><label style={lab} htmlFor={`er-${item.product_id}`}>Guest pays (₦)</label><input id={`er-${item.product_id}`} inputMode="decimal" style={{ ...inp, ...tap }} value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} /></div>
      <button type="button" style={disabled({ ...btnP, ...tap }, busy || !Number(par) || !Number(price))} disabled={busy || !Number(par) || !Number(price)} onClick={() => onSave(par, price)}>Save</button>
      <button type="button" style={{ ...btnG, ...tap }} onClick={onCancel}>Cancel</button>
    </div>
  )
}

function RoomRow({ room, canAct, onDone, setErr, setNote }) {
  const [open, setOpen] = useState(false)
  const [vals, setVals] = useState({})
  const [busy, setBusy] = useState(false)
  const run = async (fn) => { setBusy(true); setErr(''); setNote(''); try { return await fn() } catch (e) { setErr(hospError(e)); return null } finally { setBusy(false) } }
  const restock = async () => {
    const r = await run(() => restockMinibar(room.unit_id))
    if (r) { setNote(r.added.length ? `Room ${r.number} restocked: ${r.added.map((a) => `${a.quantity} × ${a.label}`).join(', ')}.` : r.message); onDone() }
  }
  const counts = () => room.items.filter((i) => i.qty !== null && i.qty !== undefined).map((i) => ({ product_id: i.product_id, present: Number(vals[i.product_id] ?? i.qty) }))
  const check = async () => {
    const r = await run(() => checkMinibar(room.unit_id, counts()))
    if (r) { setNote(`Room ${r.number}: ${r.message}${r.total_kobo ? ` (${money(r.total_kobo)}: ${r.lines.map((l) => `${l.quantity} × ${l.label}`).join(', ')})` : ''}`); setOpen(false); setVals({}); onDone() }
  }
  const state = !room.stocked ? ['Not stocked', '#6B7280'] : room.needs_restock ? ['Needs restock', '#9A4B00'] : ['Full', '#166534']
  return (
    <div style={{ ...card, padding: 12, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span><b style={{ color: ds.dark, fontSize: 16 }}>Room {room.number}</b>{room.guest_name && <span style={{ color: ds.gray }}> · {room.guest_name}</span>}</span>
        <span style={{ color: state[1], fontWeight: 700, fontSize: 13.5 }}>{state[0]}</span>
      </div>
      {room.stocked && <div style={{ color: ds.gray, fontSize: 13.5 }}>{room.items.map((i) => `${i.label} ${i.qty ?? 0}/${i.par}`).join(' · ')}{room.last_checked ? ` · checked ${when(room.last_checked)}` : ''}</div>}
      {room.last_not_billed && <div style={{ color: '#9A4B00', fontSize: 13.5 }}>The last check found missing items that could not be billed (no guest was checked in).</div>}
      {canAct && !open && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {room.needs_restock && <button type="button" style={disabled({ ...btnP, minHeight: 40 }, busy)} disabled={busy} onClick={restock}>{room.stocked ? 'Restock to full' : 'Stock this room'}</button>}
          {room.stocked && <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setOpen(true)}>Check mini-bar</button>}
        </div>)}
      {open && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ color: ds.gray, fontSize: 13.5 }}>Count what is in the mini-bar now. Anything missing is charged to the guest's bill.</div>
          {room.items.filter((i) => i.qty !== null && i.qty !== undefined).map((i) => (
            <div key={i.product_id} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
              <label htmlFor={`mc-${room.unit_id}-${i.product_id}`} style={{ color: ds.dark }}>{i.label} <span style={{ color: ds.gray }}>(was {i.qty})</span></label>
              <input id={`mc-${room.unit_id}-${i.product_id}`} inputMode="numeric" style={{ ...inp, ...tap, width: 80 }} value={vals[i.product_id] ?? String(i.qty)} onChange={(e) => setVals({ ...vals, [i.product_id]: digits(e.target.value) })} /></div>))}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={check}>Save check</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => { setOpen(false); setVals({}) }}>Cancel</button></div>
        </div>)}
    </div>
  )
}

export function MinibarTab({ property, canManage, setErr }) {
  const [setup, setSetup] = useState(null)
  const [rooms, setRooms] = useState(null)
  const [unbilled, setUnbilled] = useState([])
  const [note, setNote] = useState('')
  const load = useCallback(() => {
    getMinibar(property.id).then(setSetup).catch((e) => setErr(hospError(e)))
    getMinibarRooms(property.id).then(setRooms).catch((e) => setErr(hospError(e)))
    if (canManage) getMinibarUnbilled(property.id).then(setUnbilled).catch(() => setUnbilled([]))
  }, [property.id, canManage, setErr])
  useEffect(() => { load() }, [load])
  if (!setup || !rooms) return <div style={{ color: ds.gray }}>Loading…</div>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {note && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{note}</div>}
      {canManage && <SetupCard property={property} setup={setup} onChanged={load} setErr={setErr} />}
      {canManage && unbilled.length > 0 && (
        <div style={{ ...card, display: 'grid', gap: 6, borderColor: '#E4A11B' }}>
          <div style={lab}>Missing from a room but not billed</div>
          <div style={{ color: ds.gray, fontSize: 13.5 }}>These were found after the guest had left, so there was no open bill to charge. Decide whether to follow up.</div>
          {unbilled.map((u) => <div key={u.id} style={{ fontSize: 14, color: ds.dark }}>Room {u.room} · {when(u.checked_at)} · {u.lines.map((l) => `${l.quantity} × ${l.label}`).join(', ')} · <b>{money(u.total_kobo)}</b></div>)}
        </div>)}
      {setup.items.length === 0 ? <div style={{ ...card, color: ds.gray }}>{canManage ? 'Add the mini-bar items above, then rooms can be stocked.' : 'The mini-bar list has not been set up yet. Ask a manager.'}</div> : (
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
          {rooms.map((r) => <RoomRow key={`${r.unit_id}-${r.last_checked}-${r.needs_restock}`} room={r} canAct onDone={load} setErr={setErr} setNote={setNote} />)}
        </div>)}
    </div>
  )
}
