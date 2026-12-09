/**
 * frontend/src/modules/hospitality/HospitalityRooms.jsx
 * HOSP-1 — room types with their nightly price, special-date prices, and the rooms themselves.
 * Managers change things; everyone else sees them.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, Pencil, X, Settings } from 'lucide-react'
import { ds } from '../../utils/ds'
import { pill } from './tabPill'
import MediaManager from './MediaManager'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getMedia, getUnitTypes, createUnitType, updateUnitType, getRates, addRate, deleteRate, getUnits, createUnits, updateUnit, updateProperty, getProperties,
  hospError, toKobo, toNaira,
} from '../../services/hospitality.service'

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' }
const h = { margin: '0 0 12px', fontSize: 16, color: ds.dark }

function TypeRow({ type, canManage, onChanged, onError }) {
  const [rate, setRate] = useState(String(toNaira(type.base_rate_kobo)))
  const [rates, setRates] = useState(null)
  const [form, setForm] = useState({ label: '', start_date: '', end_date: '', rate_naira: '' })
  const [busy, setBusy] = useState(false)

  const loadRates = useCallback(() => { getRates(type.id).then(setRates).catch((e) => onError(hospError(e))) }, [type.id, onError])
  useEffect(() => { loadRates() }, [loadRates])

  const run = async (fn) => {
    setBusy(true); onError('')
    try { await fn() } catch (e) { onError(hospError(e)) } finally { setBusy(false) }
  }
  const rateChanged = toKobo(rate) !== Number(type.base_rate_kobo)

  return (
    <div style={{ padding: '14px 0', borderTop: `1px solid ${ds.border}` }}>
      <div style={grid}>
        <div><strong style={{ color: ds.dark }}>{type.name}</strong><div style={{ color: ds.gray, fontSize: 13 }}>Sleeps {type.max_guests}</div></div>
        <div><label style={lab} htmlFor={`tr-${type.id}`}>Price per night (₦)</label>
          <input id={`tr-${type.id}`} style={inp} type="number" min="0" value={rate} disabled={!canManage} onChange={(e) => setRate(e.target.value)} /></div>
        {canManage && rateChanged && (
          <div><button type="button" style={disabled(btnP, busy)} disabled={busy}
            onClick={() => run(async () => { await updateUnitType(type.id, { base_rate_kobo: toKobo(rate) }); onChanged() })}>Save price</button></div>)}
      </div>
      <div style={{ marginTop: 10 }}>
        <div style={{ ...lab, marginBottom: 6 }}>Special prices</div>
        {rates && rates.length === 0 && <div style={{ color: ds.gray, fontSize: 13.5 }}>None. The normal price applies every night.</div>}
        {(rates || []).map((r) => (
          <div key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'center', fontSize: 14, minHeight: 36, flexWrap: 'wrap' }}>
            <span>{r.label || 'Special price'} · {r.start_date} to {r.end_date}</span>
            <strong>{nairaShort(toNaira(r.rate_kobo))}</strong>
            {canManage && <button type="button" style={btnG} disabled={busy} onClick={() => run(async () => { await deleteRate(r.id); loadRates() })}>Remove</button>}
          </div>
        ))}
        {canManage && (
          <div style={{ ...grid, marginTop: 8 }}>
            <div><label style={lab} htmlFor={`sl-${type.id}`}>Name (optional)</label>
              <input id={`sl-${type.id}`} style={inp} maxLength={80} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></div>
            <div><label style={lab} htmlFor={`ss-${type.id}`}>From</label>
              <input id={`ss-${type.id}`} style={inp} type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></div>
            <div><label style={lab} htmlFor={`se-${type.id}`}>To</label>
              <input id={`se-${type.id}`} style={inp} type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></div>
            <div><label style={lab} htmlFor={`sr-${type.id}`}>Price (₦)</label>
              <input id={`sr-${type.id}`} style={inp} type="number" min="0" value={form.rate_naira} onChange={(e) => setForm({ ...form, rate_naira: e.target.value })} /></div>
            <div><button type="button" style={disabled(btnG, busy || !form.start_date || !form.end_date || form.rate_naira === '')}
              disabled={busy || !form.start_date || !form.end_date || form.rate_naira === ''}
              onClick={() => run(async () => {
                await addRate(type.id, { label: form.label.trim() || null, start_date: form.start_date, end_date: form.end_date, rate_kobo: toKobo(form.rate_naira) })
                setForm({ label: '', start_date: '', end_date: '', rate_naira: '' }); loadRates()
              })}>Add special price</button></div>
          </div>
        )}
      </div>
    </div>
  )
}

/* HOSP-8g: room types as a catalogue of photo cards. Opening a card shows the price and special-price editor. */
function TypeCard({ type, units, cover, open, onToggle, canManage, onChanged, onError }) {
  const mine = units.filter((u) => u.unit_type_id === type.id)
  return (
    <div id={`type-card-${type.id}`} style={{ border: `1.5px solid ${open ? ds.teal : ds.border}`, borderRadius: 14, overflow: 'hidden', background: '#fff', display: 'flex', flexDirection: 'column' }}>
      {cover
        ? <img src={cover} alt={`${type.name}`} loading="lazy" style={{ width: '100%', height: 170, objectFit: 'cover', display: 'block' }} />
        : <div style={{ height: 170, background: '#EEF1F6', color: ds.gray, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>No photo yet</div>}
      <div style={{ padding: 14, display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <strong style={{ color: ds.dark, fontSize: 17 }}>{type.name}</strong>
          <span style={{ color: ds.gray, fontSize: 13 }}>Sleeps {type.max_guests} · {mine.length} room{mine.length === 1 ? '' : 's'}</span>
        </div>
        <div style={{ color: ds.dark }}><span style={{ fontSize: 22, fontWeight: 800 }}>{nairaShort(toNaira(type.base_rate_kobo))}</span><span style={{ color: ds.gray, fontSize: 13 }}> a night</span></div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {mine.map((u) => <span key={u.id} style={{ fontSize: 12, fontWeight: 700, padding: '3px 9px', borderRadius: 6, background: '#EEF1F6', color: '#3B4254' }}>{u.number}</span>)}
        </div>
        <div><button type="button" style={{ ...btnG, minHeight: 44 }} aria-expanded={open} onClick={onToggle}>{open ? 'Close' : canManage ? 'Edit price and special prices' : 'See special prices'}</button></div>
      </div>
      {open && <div style={{ padding: '0 14px 14px' }}><TypeRow type={type} canManage={canManage} onChanged={onChanged} onError={onError} /></div>}
    </div>
  )
}

function RoomTypes({ property, canManage, focus }) {
  const [types, setTypes] = useState([])
  const [units, setUnits] = useState([])
  const [err, setErr] = useState('')
  const [newType, setNewType] = useState({ name: '', max_guests: 2, rate_naira: '' })
  const [busy, setBusy] = useState(false)
  const [covers, setCovers] = useState({})
  const [openId, setOpenId] = useState('')

  const load = useCallback(() => {
    Promise.all([getUnitTypes(property.id), getUnits(property.id)])
      .then(([t, u]) => { setTypes(t); setUnits(u) })
      .catch((e) => setErr(hospError(e)))
  }, [property.id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    getMedia(property.id).then((m) => setCovers(Object.fromEntries((m.types || []).map((t) => [t.id, t.photos?.[0]?.url || ''])))).catch(() => setCovers({}))
  }, [property.id])

  const run = async (fn) => {
    setBusy(true); setErr('')
    try { await fn() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const focused = useRef(null)
  useEffect(() => {
    if (!focus || focused.current === focus.n || !types.some((t) => t.id === focus.id)) return
    focused.current = focus.n
    setOpenId(focus.id)
    setTimeout(() => document.getElementById(`type-card-${focus.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150)
  }, [focus, types])
  const countOf = (t) => units.filter((u) => u.unit_type_id === t.id).length
  const single = types.filter((t) => countOf(t) === 1)
  const shared = types.filter((t) => countOf(t) !== 1)
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      {focus?.notice && <div role="status" style={{ background: '#E8F7EF', border: '1px solid #BFE5CF', color: '#1F6F43', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{focus.notice}</div>}
      <section style={card} aria-label="Room types and prices">
        <h3 style={h}>Room types and prices</h3>
        <p style={{ margin: '0 0 12px', color: ds.gray, fontSize: 14 }}>Every room of a type starts with the type’s price and photos.</p>
        {types.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No room types yet.{canManage ? ' Add your first one below.' : ''}</p>}
        {[['Shared by several rooms', shared], ['Individual rooms, each with its own price and photos', single]].map(([title, list]) => list.length > 0 && (
          <div key={title} style={{ marginTop: 6 }}>
            {single.length > 0 && <div style={{ ...lab, margin: '10px 0 8px' }}>{title}</div>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
              {list.map((t) => <TypeCard key={t.id} type={t} units={units} cover={covers[t.id]} open={openId === t.id} onToggle={() => setOpenId(openId === t.id ? '' : t.id)} canManage={canManage} onChanged={load} onError={setErr} />)}
            </div>
          </div>))}
        {canManage && (
          <div style={{ ...grid, marginTop: 14, paddingTop: 14, borderTop: `1px solid ${ds.border}` }}>
            <div><label style={lab} htmlFor="nt-n">New room type</label>
              <input id="nt-n" style={inp} maxLength={80} placeholder="Deluxe, Studio…" value={newType.name} onChange={(e) => setNewType({ ...newType, name: e.target.value })} /></div>
            <div><label style={lab} htmlFor="nt-g">Sleeps</label>
              <input id="nt-g" style={inp} type="number" min="1" max="50" value={newType.max_guests} onChange={(e) => setNewType({ ...newType, max_guests: e.target.value })} /></div>
            <div><label style={lab} htmlFor="nt-r">Price per night (₦)</label>
              <input id="nt-r" style={inp} type="number" min="0" value={newType.rate_naira} onChange={(e) => setNewType({ ...newType, rate_naira: e.target.value })} /></div>
            <div><button type="button" style={disabled(btnP, busy || !newType.name.trim())} disabled={busy || !newType.name.trim()}
              onClick={() => run(async () => {
                await createUnitType(property.id, { name: newType.name.trim(), max_guests: Number(newType.max_guests) || 2, base_rate_kobo: toKobo(newType.rate_naira) })
                setNewType({ name: '', max_guests: 2, rate_naira: '' }); load()
              })}>Add room type</button></div>
          </div>
        )}
      </section>

      {types.length > 0 && <MediaManager property={property} canManage={canManage} />}
    </div>
  )
}

/* ROOMS-FLOW-1: the rooms of the hotel. A total number of rooms is set once, floors and types are shared attributes, and every room has its own name. */
const chipStyle = { fontSize: 12.5, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: '#EEF1F6', color: '#3B4254' }
const splitNames = (text) => [...new Set(String(text || '').split('\n').map((n) => n.trim().replace(/\s+/g, ' ')).filter(Boolean))]

/* A dialog in the middle of the screen, so what you opened is in focus wherever you clicked. Esc, the X and the backdrop close it. */
function Dialog({ title, onClose, children }) {
  const box = useRef(null)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current() }
    document.addEventListener('keydown', onKey)
    box.current?.querySelector('input, select, textarea')?.focus()
    return () => { document.body.style.overflow = prev; document.removeEventListener('keydown', onKey) }
  }, [])
  return (
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) closeRef.current() }}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(20,33,61,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title}
        style={{ background: '#fff', borderRadius: 14, width: 'min(720px, 100%)', maxHeight: '92vh', overflowY: 'auto', padding: 22, boxSizing: 'border-box', boxShadow: '0 20px 60px rgba(20,33,61,0.3)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 20, color: ds.dark }}>{title}</h3>
          <button type="button" aria-label="Close" onClick={onClose} style={{ ...btnG, minWidth: 44, padding: 0 }}><X size={18} aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

function CountCard({ created, total, canManage, busy, onSaveTotal }) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(String(total ?? ''))
  const left = total == null ? null : Math.max(total - created, 0)
  const over = total != null && created > total
  const pct = total ? Math.min(100, Math.round((created / total) * 100)) : 0
  return (
    <section style={card} aria-label="Rooms created">
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ color: ds.gray, fontSize: 13.5, fontWeight: 600 }}>Rooms created</div>
          <div style={{ fontSize: 30, fontWeight: 800, color: ds.dark, margin: '2px 0 8px' }}>
            {created}{total != null && <span style={{ fontSize: 18, fontWeight: 600, color: ds.gray }}> of {total}</span>}
          </div>
          {total != null && (
            <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(created, total)} style={{ height: 10, borderRadius: 5, background: ds.border }}>
              <div style={{ height: 10, borderRadius: 5, background: over ? '#B7791F' : ds.teal, width: `${pct}%` }} />
            </div>)}
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 8 }}>
            {total == null && 'Tell us how many rooms the hotel has, and we will count them for you.'}
            {total != null && !over && (left === 0 ? 'All your rooms are created. You can still add more.' : <><b style={{ color: ds.dark }}>{left} room{left === 1 ? '' : 's'} left</b> to reach your total. You can always add more.</>)}
            {over && <>You have {created - total} more than your total of {total}.</>}
          </div>
        </div>
        {canManage && !editing && (
          <button type="button" style={btnG} onClick={() => { setVal(String(total ?? created)); setEditing(true) }}>{total == null ? 'Set total rooms' : 'Change total'}</button>)}
        {canManage && editing && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div><label style={lab} htmlFor="rf-total">Total rooms in the hotel</label>
              <input id="rf-total" style={{ ...inp, width: 140 }} type="number" min="0" max="5000" value={val} onChange={(e) => setVal(e.target.value)} /></div>
            <button type="button" style={disabled(btnP, busy || val === '')} disabled={busy || val === ''}
              onClick={async () => { if (await onSaveTotal(Number(val))) setEditing(false) }}>Save</button>
            <button type="button" style={btnG} onClick={() => setEditing(false)}>Cancel</button>
          </div>)}
      </div>
    </section>
  )
}

function FloorsCard({ floors, canManage, busy, onSave }) {
  const [name, setName] = useState('')
  const addFloor = async () => { const n = name.trim(); if (n && await onSave([...floors, n])) setName('') }
  return (
    <section style={card} aria-label="Floors">
      <h3 style={h}>Floors</h3>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {floors.length === 0 && <span style={{ color: ds.gray, fontSize: 14 }}>No floors yet. Add them so each room can say where it is.</span>}
        {floors.map((f) => (
          <span key={f} style={{ ...chipStyle, display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 32, fontSize: 14 }}>{f}
            {canManage && <button type="button" aria-label={`Remove ${f}`} disabled={busy} onClick={() => onSave(floors.filter((x) => x !== f))}
              style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 16, color: ds.gray, minWidth: 28, minHeight: 28 }}>×</button>}
          </span>))}
      </div>
      {canManage && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 200px', maxWidth: 280 }}><label style={lab} htmlFor="fl-n">Add a floor</label>
            <input id="fl-n" style={inp} maxLength={20} placeholder="Ground floor, 1st floor…" value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') addFloor() }} /></div>
          <button type="button" style={disabled(btnG, busy || !name.trim())} disabled={busy || !name.trim()} onClick={addFloor}>Add floor</button>
        </div>)}
    </section>
  )
}

function AddRooms({ property, types, floors, created, total, busy, onDone, onClose, run }) {
  const [f, setF] = useState({ unit_type_id: types[0]?.id || '', floor: '', mode: 'names', names: '', prefix: '', start: 1, count: 4 })
  const names = f.mode === 'names' ? splitNames(f.names) : []
  const count = f.mode === 'names' ? names.length : Math.max(0, Number(f.count) || 0)
  const preview = f.mode === 'names' ? names : Array.from({ length: Math.min(count, 12) }, (_, i) => `${f.prefix.trim()}${(Number(f.start) || 0) + i}`)
  const after = created + count
  const raise = total != null && after > total
  const type = types.find((t) => t.id === f.unit_type_id)
  const go = () => run(async () => {
    if (raise) await updateProperty(property.id, { total_rooms: after })
    const body = f.mode === 'names'
      ? { unit_type_id: f.unit_type_id, names, floor: f.floor || null }
      : { unit_type_id: f.unit_type_id, prefix: f.prefix.trim(), start: Number(f.start) || 0, count, floor: f.floor || null }
    const r = await createUnits(property.id, body)
    onDone(`Added ${r.created.length} room${r.created.length === 1 ? '' : 's'}${r.skipped.length ? `; ${r.skipped.length} already existed (${r.skipped.slice(0, 3).join(', ')}${r.skipped.length > 3 ? '…' : ''})` : ''}.`)
  })
  return (
    <Dialog title="Add rooms" onClose={onClose}>
      {total != null && <div style={{ color: ds.gray, fontSize: 14, marginBottom: 12 }}>You have <b style={{ color: ds.dark }}>{Math.max(total - created, 0)} left</b> of your {total}.</div>}
      <div style={grid}>
        <div><label style={lab} htmlFor="ad-t">Room type</label>
          <select id="ad-t" style={inp} value={f.unit_type_id} onChange={(e) => setF({ ...f, unit_type_id: e.target.value })}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        <div><label style={lab} htmlFor="ad-f">Floor</label>
          <select id="ad-f" style={inp} value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })}>
            <option value="">Not set</option>{floors.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
      </div>
      <div style={{ display: 'flex', gap: 8, margin: '14px 0 10px', flexWrap: 'wrap' }} role="group" aria-label="How to name the rooms">
        <button type="button" style={pill(f.mode === 'names')} aria-pressed={f.mode === 'names'} onClick={() => setF({ ...f, mode: 'names' })}>Name them myself</button>
        <button type="button" style={pill(f.mode === 'numbers')} aria-pressed={f.mode === 'numbers'} onClick={() => setF({ ...f, mode: 'numbers' })}>Number them</button>
      </div>
      {f.mode === 'names' ? (
        <div><label style={lab} htmlFor="ad-n">One name per line</label>
          <textarea id="ad-n" style={{ ...inp, minHeight: 120, resize: 'vertical' }} placeholder={'Garden View\nLagoon Suite\nRoom 101'} value={f.names} onChange={(e) => setF({ ...f, names: e.target.value })} /></div>
      ) : (
        <div style={grid}>
          <div><label style={lab} htmlFor="ad-p">Letters before the number</label>
            <input id="ad-p" style={inp} maxLength={10} placeholder="Room " value={f.prefix} onChange={(e) => setF({ ...f, prefix: e.target.value })} /></div>
          <div><label style={lab} htmlFor="ad-s">Start at</label>
            <input id="ad-s" style={inp} type="number" min="0" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></div>
          <div><label style={lab} htmlFor="ad-c">How many</label>
            <input id="ad-c" style={inp} type="number" min="1" max="500" value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} /></div>
        </div>)}
      {preview.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ ...lab, marginBottom: 6 }}>What you will get</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{preview.map((n) => <span key={n} style={chipStyle}>{n}</span>)}{count > preview.length && <span style={{ color: ds.gray, fontSize: 13 }}>and {count - preview.length} more</span>}</div>
          {type && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 8 }}>Each starts at the {type.name} price of {nairaShort(toNaira(type.base_rate_kobo))} a night.</div>}
        </div>)}
      {raise && <div style={{ background: '#FFF8E6', border: '1px solid #F3DFA2', borderRadius: 10, padding: '10px 14px', fontSize: 14, marginTop: 12 }}>
        That is more than your total of {total}. Adding them raises your total to {after}.</div>}
      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        <button type="button" style={disabled(btnP, busy || count < 1 || !f.unit_type_id)} disabled={busy || count < 1 || !f.unit_type_id} onClick={go}>
          {count > 0 ? `Add ${count} room${count === 1 ? '' : 's'}` : 'Add rooms'}</button>
        <button type="button" style={btnG} onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  )
}

function EditRoom({ unit, types, floors, busy, shared, onSave, onOwn, onClose }) {
  const [f, setF] = useState({ number: unit.number, unit_type_id: unit.unit_type_id, floor: unit.floor || '' })
  const [confirm, setConfirm] = useState(false)
  const type = types.find((t) => t.id === f.unit_type_id)
  const floorOptions = f.floor && !floors.includes(f.floor) ? [...floors, f.floor] : floors
  return (
    <Dialog title={`Edit ${unit.number}`} onClose={onClose}>
      <div style={grid}>
        <div><label style={lab} htmlFor="er-n">Room name</label>
          <input id="er-n" style={inp} maxLength={40} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></div>
        <div><label style={lab} htmlFor="er-t">Room type</label>
          <select id="er-t" style={inp} value={f.unit_type_id} onChange={(e) => setF({ ...f, unit_type_id: e.target.value })}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        <div><label style={lab} htmlFor="er-f">Floor</label>
          <select id="er-f" style={inp} value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })}>
            <option value="">Not set</option>{floorOptions.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
      </div>
      {type && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 10 }}>Price: {nairaShort(toNaira(type.base_rate_kobo))} a night, set on the {type.name} room type. Change it under “Room types and prices”.</div>}
      {shared && (
        <div style={{ marginTop: 12, padding: '12px 14px', background: '#F5F8FF', border: `1px solid ${ds.border}`, borderRadius: 10 }}>
          <div style={{ fontSize: 14, color: ds.dark, marginBottom: 8 }}>Need a different price, photos or special prices for just this room? Make it a room type of its own. It keeps its name and floor, and starts with the same price.</div>
          <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={() => onOwn(unit)}>Give this room its own price and photos</button>
        </div>)}
      <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" style={disabled(btnP, busy || !f.number.trim())} disabled={busy || !f.number.trim()}
          onClick={() => onSave(unit.id, { number: f.number.trim(), unit_type_id: f.unit_type_id, floor: f.floor || null })}>Save room</button>
        <button type="button" style={btnG} onClick={onClose}>Cancel</button>
        <span style={{ marginLeft: 'auto' }}>
          {!confirm
            ? <button type="button" style={btnG} onClick={() => setConfirm(true)}>Remove from list</button>
            : <><span style={{ fontSize: 14, color: ds.gray, marginRight: 8 }}>Past bookings keep this room. It will stop showing here.</span>
              <button type="button" style={disabled({ ...btnG, color: ds.red, borderColor: '#F5C2C2' }, busy)} disabled={busy} onClick={() => onSave(unit.id, { is_active: false })}>Yes, remove it</button></>}
        </span>
      </div>
    </Dialog>
  )
}

const HK = { clean: 'Clean', dirty: 'Needs cleaning', cleaning: 'Being cleaned', inspect: 'To inspect', out_of_service: 'Out of service' }

function RoomsList({ property, canManage, onNeedTypes, onOwnType }) {
  const [types, setTypes] = useState([])
  const [units, setUnits] = useState([])
  const [total, setTotal] = useState(property.total_rooms ?? null)
  const [floors, setFloors] = useState(Array.isArray(property.floors) ? property.floors : [])
  const [loaded, setLoaded] = useState(false)
  const [panel, setPanel] = useState(null)       // 'add' | { edit: unit }
  const [typeFilter, setTypeFilter] = useState('')
  const [floorFilter, setFloorFilter] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    // The property row is read again here: the parent's copy does not know about a total or floors saved a moment ago.
    Promise.all([getUnitTypes(property.id), getUnits(property.id), getProperties()])
      .then(([t, u, ps]) => {
        const fresh = ps.find((x) => x.id === property.id)
        setTypes(t.filter((x) => x.is_active !== false)); setUnits(u)
        if (fresh) { setTotal(fresh.total_rooms ?? null); setFloors(Array.isArray(fresh.floors) ? fresh.floors : []) }
        setLoaded(true)
      })
      .catch((e) => setErr(hospError(e)))
  }, [property.id])
  useEffect(() => { load() }, [load])

  const run = async (fn) => {
    setBusy(true); setErr(''); setNote('')
    try { await fn(); return true } catch (e) { setErr(hospError(e)); return false } finally { setBusy(false) }
  }
  const saveProperty = (patch, apply) => run(async () => { const r = await updateProperty(property.id, patch); apply(r) })
  const typeById = Object.fromEntries(types.map((t) => [t.id, t]))
  // A room that needs its own price or photos becomes a room type of one room: bookings already price and count per type.
  const giveOwnType = (unit) => run(async () => {
    const from = typeById[unit.unit_type_id]
    const t = await createUnitType(property.id, { name: unit.number, max_guests: from?.max_guests || 2, base_rate_kobo: Number(from?.base_rate_kobo || 0), description: from?.description || null })
    await updateUnit(unit.id, { unit_type_id: t.id })
    setPanel(null)
    onOwnType(t.id, `${unit.number} is now a room type of its own. Set its price, special prices and photos below.`)
  })
  const shown = units.filter((u) => (!typeFilter || u.unit_type_id === typeFilter) && (!floorFilter || (u.floor || '') === floorFilter))
  const floorNames = [...new Set([...floors, ...units.map((u) => u.floor).filter(Boolean)])]

  if (!loaded) return <div style={{ color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      {note && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{note}</div>}
      <CountCard created={units.length} total={total} canManage={canManage} busy={busy}
        onSaveTotal={(n) => saveProperty({ total_rooms: n }, (r) => setTotal(r.total_rooms ?? n))} />

      {types.length === 0 ? (
        <section style={card}><p style={{ margin: 0, color: ds.dark }}>Before adding rooms, set up your room types (like Standard, Deluxe, Premium) and their prices.</p>
          {canManage && <div style={{ marginTop: 12 }}><button type="button" style={btnP} onClick={onNeedTypes}><Settings size={16} aria-hidden="true" />Set up room types</button></div>}</section>
      ) : (
        <>
          <FloorsCard floors={floors} canManage={canManage} busy={busy}
            onSave={(next) => saveProperty({ floors: next }, (r) => setFloors(r.floors || next))} />
          {panel === 'add' && canManage && (
            <AddRooms property={property} types={types} floors={floorNames} created={units.length} total={total} busy={busy} run={run}
              onClose={() => setPanel(null)} onDone={(msg) => { setPanel(null); setNote(msg); load() }} />)}
          {panel?.edit && canManage && (
            <EditRoom key={panel.edit.id} unit={panel.edit} types={types} floors={floorNames} busy={busy} onClose={() => setPanel(null)}
              shared={units.filter((u) => u.unit_type_id === panel.edit.unit_type_id).length > 1} onOwn={giveOwnType}
              onSave={(id, patch) => run(async () => { await updateUnit(id, patch); setPanel(null); setNote(patch.is_active === false ? 'Room removed from the list.' : 'Room saved.'); load() })} />)}

          <section style={card} aria-label="Rooms">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <h3 style={{ ...h, margin: 0 }}>Rooms ({units.length})</h3>
              {canManage && panel !== 'add' && <button type="button" style={btnP} onClick={() => { setPanel('add'); setNote('') }}><Plus size={16} aria-hidden="true" />Add rooms</button>}
            </div>
            {units.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                <button type="button" style={pill(!typeFilter)} onClick={() => setTypeFilter('')}>All {units.length}</button>
                {types.map((t) => <button key={t.id} type="button" style={pill(typeFilter === t.id)} onClick={() => setTypeFilter(typeFilter === t.id ? '' : t.id)}>{t.name} {units.filter((u) => u.unit_type_id === t.id).length}</button>)}
              </div>)}
            {units.length > 0 && floorNames.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                <button type="button" style={pill(!floorFilter)} onClick={() => setFloorFilter('')}>All floors</button>
                {floorNames.map((f) => <button key={f} type="button" style={pill(floorFilter === f)} onClick={() => setFloorFilter(floorFilter === f ? '' : f)}>{f}</button>)}
              </div>)}
            {units.length === 0 && (
              <div style={{ textAlign: 'center', padding: '20px 8px' }}>
                <div style={{ fontSize: 17, fontWeight: 700, color: ds.dark }}>Add your first rooms</div>
                <p style={{ color: ds.gray, margin: '6px 0 14px' }}>Name each room, like “Garden View”, or number them, like “Room 101”.</p>
                {canManage && <button type="button" style={btnP} onClick={() => setPanel('add')}><Plus size={16} aria-hidden="true" />Add rooms</button>}
              </div>)}
            {shown.map((u) => (
              <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
                <strong style={{ flex: '1 1 160px', minWidth: 0, color: ds.dark, fontSize: 15.5 }}>{u.number}</strong>
                <span style={{ flex: '1 1 110px', color: ds.dark, fontSize: 14 }}>{typeById[u.unit_type_id]?.name || ''}</span>
                <span style={{ flex: '1 1 90px', color: ds.gray, fontSize: 14 }}>{u.floor || 'No floor'}</span>
                <span style={{ flex: '1 1 110px', color: ds.dark, fontSize: 14, fontWeight: 600 }}>{typeById[u.unit_type_id] ? nairaShort(toNaira(typeById[u.unit_type_id].base_rate_kobo)) : ''}</span>
                <span style={{ flex: '1 1 110px', color: u.hk_status === 'out_of_service' ? ds.red : ds.gray, fontSize: 13.5 }}>{HK[u.hk_status] || ''}</span>
                {canManage && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setPanel({ edit: u }); setNote('') }}><Pencil size={15} aria-hidden="true" />Edit</button>}
              </div>))}
            {units.length > 0 && shown.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No rooms match these filters.</p>}
          </section>
        </>
      )}
    </div>
  )

}

export default function HospitalityRooms({ property, canManage }) {
  const [view, setView] = useState('rooms')
  const [focus, setFocus] = useState(null)      // a room type to open and scroll to on the Room types tab
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div role="tablist" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" role="tab" aria-selected={view === 'rooms'} style={pill(view === 'rooms')} onClick={() => setView('rooms')}>Rooms</button>
        <button type="button" role="tab" aria-selected={view === 'types'} style={pill(view === 'types')} onClick={() => setView('types')}>Room types and prices</button>
      </div>
      {view === 'rooms' ? <RoomsList key={property.id} property={property} canManage={canManage} onNeedTypes={() => setView('types')}
          onOwnType={(id, notice) => { setFocus({ id, notice, n: Date.now() }); setView('types') }} />
        : <RoomTypes key={property.id} property={property} canManage={canManage} focus={focus} />}
    </div>
  )
}
