/**
 * frontend/src/modules/hospitality/HospitalityRooms.jsx
 * ROOMS-FLOW-3 - Setup > Rooms and prices, on ONE page: the total-rooms counter, floors, and one block per room type
 * (its price, photos and rooms). A type is edited in a dialog (name, guests, price, special prices, photos); a room in another.
 * A room that needs its own price or photos becomes a type of one room and is listed under "Individual rooms".
 * Managers change things; everyone else sees them.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, Pencil, X, ChevronDown, ChevronRight, Camera } from 'lucide-react'
import { ds } from '../../utils/ds'
import { pill } from './tabPill'
import { splitRoomTypes, parseRoomList, numberRun, byFloor, checkRooms, groupRooms, MAX_ROOMS } from './roomLogic'                // ROOMS-FIX-1
import { ScopedMedia } from './MediaManager'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getMedia, getUnitTypes, createUnitType, updateUnitType, getRates, addRate, deleteRate, getUnits, createUnits, updateUnit,
  updateProperty, getProperties, hospError, toKobo, toNaira,
} from '../../services/hospitality.service'

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' }
const chipStyle = { fontSize: 12.5, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: '#EEF1F6', color: '#3B4254' }
const SHOW_FIRST = 3          // rooms listed under a type before "Show more rooms"
const linkBtn = { border: 0, background: 'transparent', color: ds.tealDark, fontWeight: 700, fontSize: 14, cursor: 'pointer', minHeight: 36, fontFamily: ds.fontDm }

/* A dialog in the middle of the screen, so what you opened is in focus wherever you clicked. Esc, the X and the backdrop close it. */
function Dialog({ title, onClose, children, wide }) {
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
        style={{ background: '#fff', borderRadius: 14, width: `min(${wide ? 800 : 720}px, 100%)`, maxHeight: '92vh', overflowY: 'auto', padding: 22, boxSizing: 'border-box', boxShadow: '0 20px 60px rgba(20,33,61,0.3)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 20, color: ds.dark }}>{title}</h3>
          <button type="button" aria-label="Close" onClick={onClose} style={{ ...btnG, minWidth: 44, padding: 0 }}><X size={18} aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

function CountCard({ created, total, canManage, busy, onSaveTotal, onAddType, onPhotos }) {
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
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" style={btnG} onClick={() => { setVal(String(total ?? created)); setEditing(true) }}>{total == null ? 'Set total rooms' : 'Change total'}</button>
            <button type="button" style={btnG} onClick={onPhotos}><Camera size={16} aria-hidden="true" />Hotel photos</button>
            <button type="button" style={btnP} onClick={onAddType}><Plus size={16} aria-hidden="true" />Add room type</button>
          </div>)}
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

function FloorsDialog({ floors, busy, onSave, onClose }) {
  const [name, setName] = useState('')
  const addFloor = async () => { const n = name.trim(); if (n && await onSave([...floors, n])) setName('') }
  return (
    <Dialog title="Floors" onClose={onClose}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {floors.length === 0 && <span style={{ color: ds.gray, fontSize: 14 }}>No floors yet. Add them so each room can say where it is.</span>}
        {floors.map((f) => (
          <span key={f} style={{ ...chipStyle, display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 32, fontSize: 14 }}>{f}
            <button type="button" aria-label={`Remove ${f}`} disabled={busy} onClick={() => onSave(floors.filter((x) => x !== f))}
              style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 16, color: ds.gray, minWidth: 28, minHeight: 28 }}>×</button>
          </span>))}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 200px', maxWidth: 300 }}><label style={lab} htmlFor="fl-n">Add a floor</label>
          <input id="fl-n" style={inp} maxLength={20} placeholder="Ground floor, 1st floor…" value={name} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addFloor() }} /></div>
        <button type="button" style={disabled(btnG, busy || !name.trim())} disabled={busy || !name.trim()} onClick={addFloor}>Add floor</button>
      </div>
      <div style={{ marginTop: 16 }}><button type="button" style={btnP} onClick={onClose}>Done</button></div>
    </Dialog>
  )
}

/* Special prices: a different price for a date range (ranges cannot overlap). */
function SpecialPrices({ type, canManage, onError }) {
  const [rates, setRates] = useState(null)
  const [form, setForm] = useState({ label: '', start_date: '', end_date: '', rate_naira: '' })
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { getRates(type.id).then(setRates).catch((e) => onError(hospError(e))) }, [type.id, onError])
  useEffect(() => { load() }, [load])
  const run = async (fn) => { setBusy(true); onError(''); try { await fn() } catch (e) { onError(hospError(e)) } finally { setBusy(false) } }
  const y = new Date().getFullYear()
  const ok = form.start_date && form.end_date && form.rate_naira !== ''
  return (
    <div>
      <div style={{ fontSize: 15, fontWeight: 700, color: ds.dark, marginBottom: 4 }}>Special prices</div>
      <div style={{ color: ds.gray, fontSize: 14, marginBottom: 6 }}>A different price for a range of dates. Dates cannot overlap.</div>
      {rates && rates.length === 0 && <div style={{ color: ds.gray, fontSize: 14 }}>None. The normal price applies every night.</div>}
      {(rates || []).map((r) => (
        <div key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'center', fontSize: 14.5, minHeight: 44, flexWrap: 'wrap', borderTop: `1px solid ${ds.border}` }}>
          <span style={{ flex: '1 1 200px' }}>{r.label || 'Special price'} · {r.start_date} to {r.end_date}</span>
          <strong>{nairaShort(toNaira(r.rate_kobo))}</strong>
          {canManage && <button type="button" style={btnG} disabled={busy} onClick={() => run(async () => { await deleteRate(r.id); load() })}>Remove</button>}
        </div>))}
      {canManage && (
        <>
          <div style={{ ...grid, marginTop: 10 }}>
            <div><label style={lab} htmlFor={`sl-${type.id}`}>Name (optional)</label>
              <input id={`sl-${type.id}`} style={inp} maxLength={80} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></div>
            <div><label style={lab} htmlFor={`ss-${type.id}`}>From</label>
              <input id={`ss-${type.id}`} style={inp} type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></div>
            <div><label style={lab} htmlFor={`se-${type.id}`}>To</label>
              <input id={`se-${type.id}`} style={inp} type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></div>
            <div><label style={lab} htmlFor={`sr-${type.id}`}>Price (₦)</label>
              <input id={`sr-${type.id}`} style={inp} type="number" min="0" value={form.rate_naira} onChange={(e) => setForm({ ...form, rate_naira: e.target.value })} /></div>
            <div><button type="button" style={disabled(btnG, busy || !ok)} disabled={busy || !ok}
              onClick={() => run(async () => {
                await addRate(type.id, { label: form.label.trim() || null, start_date: form.start_date, end_date: form.end_date, rate_kobo: toKobo(form.rate_naira) })
                setForm({ label: '', start_date: '', end_date: '', rate_naira: '' }); load()
              })}>Add special price</button></div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
            <span style={{ color: ds.gray, fontSize: 14 }}>Quick start:</span>
            <button type="button" style={pill(false)} onClick={() => setForm({ ...form, label: 'Christmas and New Year', start_date: `${y}-12-20`, end_date: `${y + 1}-01-05` })}>Christmas and New Year</button>
          </div>
        </>)}
    </div>
  )
}

/* One room type: create it, or change its name, guests, price, special prices and photos. */
function TypeDialog({ type, roomCount, property, canManage, busy, run, onClose, onSaved, onCopied, onArchived }) {
  const isNew = !type
  const [f, setF] = useState({ name: type?.name || '', max_guests: String(type?.max_guests ?? 2), rate: type ? String(toNaira(type.base_rate_kobo)) : '' })
  const [err, setErr] = useState('')
  const [confirmArchive, setConfirmArchive] = useState(false)
  const body = () => ({ name: f.name.trim(), max_guests: Number(f.max_guests) || 2, base_rate_kobo: toKobo(f.rate) })
  const save = () => run(async () => {
    if (isNew) { const t = await createUnitType(property.id, body()); onSaved(t, true) } else { await updateUnitType(type.id, body()); onSaved({ ...type, ...body() }, false) }
  })
  const copy = () => run(async () => {
    const t = await createUnitType(property.id, { ...body(), name: `${type.name} copy`.slice(0, 80), description: type.description || null })
    onCopied(t)
  })
  const archive = () => run(async () => { await updateUnitType(type.id, { is_active: false }); onArchived(type) })
  const cantSave = busy || !f.name.trim() || f.rate === ''
  return (
    <Dialog title={isNew ? 'Add room type' : `Edit ${type.name}`} onClose={onClose} wide>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div style={{ display: 'grid', gap: 18 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, alignItems: 'end' }}>
          <div style={{ gridColumn: 'span 2', minWidth: 0 }}><label style={lab} htmlFor="tt-n">Room type name</label>
            <input id="tt-n" style={inp} maxLength={80} placeholder="Standard, Deluxe, Premium…" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!canManage} /></div>
          <div><label style={lab} htmlFor="tt-g">Sleeps</label>
            <input id="tt-g" style={inp} type="number" min="1" max="50" value={f.max_guests} onChange={(e) => setF({ ...f, max_guests: e.target.value })} disabled={!canManage} /></div>
          <div><label style={lab} htmlFor="tt-r">Price per night (₦)</label>
            <input id="tt-r" style={inp} type="number" min="0" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} disabled={!canManage} /></div>
        </div>
        {isNew && <div style={{ color: ds.gray, fontSize: 14 }}>You can add photos and special prices after saving. Then you can add the rooms.</div>}
        {!isNew && (
          <>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: ds.dark }}>Photos and video</div>
              <div style={{ color: ds.gray, fontSize: 14 }}>Shown for all {roomCount} room{roomCount === 1 ? '' : 's'} of this type. A video is a YouTube or Vimeo link.</div>
              <ScopedMedia property={property} canManage={canManage} typeId={type.id} title={type.name} />
            </div>
            <SpecialPrices type={type} canManage={canManage} onError={setErr} />
          </>)}
        {canManage && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', borderTop: `1px solid ${ds.border}`, paddingTop: 16 }}>
            <button type="button" style={disabled(btnP, cantSave)} disabled={cantSave} onClick={save}>{isNew ? 'Save room type' : 'Save changes'}</button>
            <button type="button" style={btnG} onClick={onClose}>{isNew ? 'Cancel' : 'Close'}</button>
            {!isNew && <button type="button" style={{ ...disabled(btnG, busy), marginLeft: 'auto' }} disabled={busy} onClick={copy}>Copy this room type</button>}
            {!isNew && (roomCount > 0
              ? <span style={{ fontSize: 13.5, color: ds.gray, flex: '1 1 100%' }}>To archive this room type, first move its {roomCount} room{roomCount === 1 ? '' : 's'} to another type.</span>
              : !confirmArchive
                ? <button type="button" style={{ ...btnG, color: ds.red, borderColor: '#F5C2C2' }} onClick={() => setConfirmArchive(true)}>Archive this room type</button>
                : <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><span style={{ fontSize: 14, color: ds.gray }}>It stops showing here. Past bookings keep it.</span>
                  <button type="button" style={{ ...btnG, color: ds.red, borderColor: '#F5C2C2' }} disabled={busy} onClick={archive}>Yes, archive it</button></span>)}
          </div>)}
      </div>
    </Dialog>
  )
}

function AddRooms({ property, types, floors, existing, created, total, busy, presetType, onDone, onClose, run }) {
  // ROOMS-ADD-1: one list takes names (JFK), numbers (101) and ranges (101-110), each with its own floor or type if wanted
  const [f, setF] = useState({ unit_type_id: presetType || types[0]?.id || '', floor: '', mode: 'list', text: '', prefix: '', start: 1, count: 4, nfloors: 3, per: 10, first: 1 })
  const base = { types, typeId: f.unit_type_id, floor: f.floor }
  const entries = f.mode === 'list' ? parseRoomList(f.text, base)
    : f.mode === 'numbers' ? numberRun({ prefix: f.prefix, start: f.start, count: f.count }, base)
      : byFloor({ floors: f.nfloors, perFloor: f.per, first: f.first, prefix: f.prefix }, floors, base)
  const checked = checkRooms(entries, existing)
  const todo = checked.filter((e) => !e.error && !e.skip)
  const problems = checked.filter((e) => e.error)
  const left = checked.filter((e) => e.skip)
  const count = todo.length
  const after = created + count
  const raise = total != null && after > total
  const tooMany = entries.length > MAX_ROOMS
  const type = types.find((t) => t.id === f.unit_type_id)
  const go = () => run(async () => {
    if (raise) await updateProperty(property.id, { total_rooms: after })
    let made = 0
    let skipped = []
    for (const g of groupRooms(checked)) {
      const r = await createUnits(property.id, { unit_type_id: g.typeId, names: g.names, floor: g.floor })
      made += r.created.length; skipped = skipped.concat(r.skipped)
    }
    onDone(`Added ${made} room${made === 1 ? '' : 's'}${skipped.length ? `; ${skipped.length} already existed (${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''})` : ''}.`)
  })
  const shown = checked.slice(0, 60)
  const set = (patch) => setF({ ...f, ...patch })
  return (
    <Dialog title="Add rooms" onClose={onClose} wide>
      {total != null && <div style={{ color: ds.gray, fontSize: 14, marginBottom: 12 }}>You have <b style={{ color: ds.dark }}>{Math.max(total - created, 0)} left</b> of your {total}.</div>}
      <div style={grid}>
        <div><label style={lab} htmlFor="ad-t">Room type</label>
          <select id="ad-t" style={inp} value={f.unit_type_id} onChange={(e) => set({ unit_type_id: e.target.value })}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        <div><label style={lab} htmlFor="ad-f">Floor</label>
          <select id="ad-f" style={inp} value={f.floor} onChange={(e) => set({ floor: e.target.value })}>
            <option value="">Not set</option>{floors.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
      </div>
      <div style={{ display: 'flex', gap: 8, margin: '14px 0 10px', flexWrap: 'wrap' }} role="group" aria-label="How to name the rooms">
        <button type="button" style={pill(f.mode === 'list')} aria-pressed={f.mode === 'list'} onClick={() => set({ mode: 'list' })}>Names, numbers or ranges</button>
        <button type="button" style={pill(f.mode === 'numbers')} aria-pressed={f.mode === 'numbers'} onClick={() => set({ mode: 'numbers' })}>Number them</button>
        <button type="button" style={pill(f.mode === 'floors')} aria-pressed={f.mode === 'floors'} onClick={() => set({ mode: 'floors' })}>Number by floor</button>
      </div>
      {f.mode === 'list' && (
        <div><label style={lab} htmlFor="ad-n">One room per line (or separate with commas)</label>
          <textarea id="ad-n" style={{ ...inp, minHeight: 130, resize: 'vertical' }} placeholder={'JFK\nEastwood, Clint\n101-110\nSky Suite | 2nd Floor | Standard'} value={f.text} onChange={(e) => set({ text: e.target.value })} />
          <div style={{ color: ds.gray, fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
            Use any words you like: a name, a number, or a range such as <b>101-110</b> or <b>101A-D</b>. To give one room its own floor or type, write <b>Name | Floor | Type</b>. Anything left out uses the type and floor chosen above.</div></div>)}
      {f.mode === 'numbers' && (
        <div style={grid}>
          <div><label style={lab} htmlFor="ad-p">Letters before the number</label>
            <input id="ad-p" style={inp} maxLength={10} placeholder="Room " value={f.prefix} onChange={(e) => set({ prefix: e.target.value })} /></div>
          <div><label style={lab} htmlFor="ad-s">Start at</label>
            <input id="ad-s" style={inp} type="number" min="0" value={f.start} onChange={(e) => set({ start: e.target.value })} /></div>
          <div><label style={lab} htmlFor="ad-c">How many</label>
            <input id="ad-c" style={inp} type="number" min="1" max="500" value={f.count} onChange={(e) => set({ count: e.target.value })} /></div>
        </div>)}
      {f.mode === 'floors' && (
        <div>
          <div style={grid}>
            <div><label style={lab} htmlFor="bf-n">How many floors</label>
              <input id="bf-n" style={inp} type="number" min="1" max="99" value={f.nfloors} onChange={(e) => set({ nfloors: e.target.value })} /></div>
            <div><label style={lab} htmlFor="bf-r">Rooms on each floor</label>
              <input id="bf-r" style={inp} type="number" min="1" max="99" value={f.per} onChange={(e) => set({ per: e.target.value })} /></div>
            <div><label style={lab} htmlFor="bf-f">First floor number</label>
              <input id="bf-f" style={inp} type="number" min="0" max="99" value={f.first} onChange={(e) => set({ first: e.target.value })} /></div>
            <div><label style={lab} htmlFor="bf-p">Letters before the number</label>
              <input id="bf-p" style={inp} maxLength={10} placeholder="Optional" value={f.prefix} onChange={(e) => set({ prefix: e.target.value })} /></div>
          </div>
          <div style={{ color: ds.gray, fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
            2 floors with 3 rooms from 1 gives 101, 102, 103, 201, 202, 203. Each floor takes the next floor name from your Floors list{floors.length ? ` (${floors.slice(0, 3).join(', ')}${floors.length > 3 ? '…' : ''})` : ', once you add some'}.</div>
        </div>)}
      {tooMany && <div style={{ ...errBox, marginTop: 12 }} role="alert">That is more than {MAX_ROOMS} rooms. Add them in two parts.</div>}
      {checked.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ ...lab, marginBottom: 6 }}>What you will get</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {shown.map((e, i) => (
              <span key={`${e.name}-${i}`} title={e.error || e.skip || ''} style={{ ...chipStyle, ...(e.error ? { background: '#FFF1F0', color: '#B42318', borderColor: '#F5C2C2' } : e.skip ? { opacity: 0.5, textDecoration: 'line-through' } : {}) }}>
                {e.name}{e.typeName && e.typeId !== f.unit_type_id ? ` · ${e.typeName}` : ''}{e.floor && e.floor !== f.floor ? ` · ${e.floor}` : ''}</span>))}
            {checked.length > shown.length && <span style={{ color: ds.gray, fontSize: 13 }}>and {checked.length - shown.length} more</span>}
          </div>
          {problems.slice(0, 5).map((e, i) => <div key={i} style={{ color: '#B42318', fontSize: 13.5, marginTop: 6 }}>{e.name ? `${e.name}: ` : ''}{e.error}</div>)}
          {left.length > 0 && <div style={{ color: '#8A5A00', fontSize: 13.5, marginTop: 6 }}>{left.length} left out: {left.slice(0, 4).map((e) => e.name).join(', ')}{left.length > 4 ? '…' : ''} ({left[0].skip.toLowerCase()})</div>}
          {type && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 8 }}>Each starts at the price of its type, for example {type.name} at {nairaShort(toNaira(type.base_rate_kobo))} a night. Rooms are named as you wrote them, and you can rename any room later.</div>}
        </div>)}
      {raise && <div style={{ background: '#FFF8E6', border: '1px solid #F3DFA2', borderRadius: 10, padding: '10px 14px', fontSize: 14, marginTop: 12 }}>
        That is more than your total of {total}. Adding them raises your total to {after}.</div>}
      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        <button type="button" style={disabled(btnP, busy || count < 1 || problems.length > 0 || tooMany)} disabled={busy || count < 1 || problems.length > 0 || tooMany} onClick={go}>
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
      {type && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 10 }}>Price: {nairaShort(toNaira(type.base_rate_kobo))} a night, set on the {type.name} room type.</div>}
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

function RoomRow({ u, canManage, onEdit }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
      <strong style={{ flex: '2 1 160px', minWidth: 0, color: ds.dark, fontSize: 15.5 }}>{u.number}</strong>
      <span style={{ flex: '1 1 100px', color: ds.gray, fontSize: 14 }}>{u.floor || 'No floor'}</span>
      <span style={{ flex: '1 1 120px', color: ds.red, fontSize: 13.5, fontWeight: 600 }}>{u.hk_status === 'out_of_service' ? '● Out of service' : ''}</span>
      {canManage && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => onEdit(u)}><Pencil size={15} aria-hidden="true" />Edit room</button>}
    </div>
  )
}

function TypeBlock({ type, rooms, total, cover, open, showAll, filtering, canManage, onToggle, onMore, onEditType, onAddRooms, onEditRoom }) {
  const list = showAll || filtering ? rooms : rooms.slice(0, SHOW_FIRST)
  const hidden = rooms.length - list.length
  return (
    <section style={{ ...card, padding: 18 }} aria-label={type.name}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} rooms of ${type.name}`} onClick={onToggle}
          style={{ border: 0, background: 'transparent', cursor: 'pointer', minWidth: 36, minHeight: 44, color: ds.gray, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
          {open ? <ChevronDown size={20} aria-hidden="true" /> : <ChevronRight size={20} aria-hidden="true" />}</button>
        {cover
          ? <img src={cover} alt="" loading="lazy" style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 10, flex: '0 0 auto' }} />
          : <div style={{ width: 96, height: 72, borderRadius: 10, background: '#EEF1F6', color: ds.gray, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, flex: '0 0 auto' }}>No photo</div>}
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: ds.dark }}>{type.name}</div>
          <div style={{ color: ds.gray, fontSize: 14 }}>Sleeps {type.max_guests} · {total} room{total === 1 ? '' : 's'}</div>
          <div><span style={{ fontSize: 21, fontWeight: 800, color: ds.dark }}>{nairaShort(toNaira(type.base_rate_kobo))}</span><span style={{ color: ds.gray, fontSize: 13.5 }}> a night</span></div>
        </div>
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={onEditType}><Pencil size={15} aria-hidden="true" />{canManage ? 'Edit price and photos' : 'See price and photos'}</button>
      </div>
      {open && (
        <div style={{ marginTop: 10, paddingLeft: 8 }}>
          {total === 0 && <div style={{ color: ds.gray, fontSize: 14.5, padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>No rooms of this type yet.</div>}
          {rooms.length === 0 && total > 0 && <div style={{ color: ds.gray, fontSize: 14.5, padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>No rooms match.</div>}
          {list.map((u) => <RoomRow key={u.id} u={u} canManage={canManage} onEdit={onEditRoom} />)}
          {hidden > 0 && <div style={{ padding: '8px 0', borderTop: `1px solid ${ds.border}` }}><button type="button" onClick={onMore} style={linkBtn}>Show {hidden} more room{hidden === 1 ? '' : 's'}</button></div>}
          {canManage && <div style={{ paddingTop: 10, borderTop: `1px solid ${ds.border}` }}><button type="button" style={{ ...btnG, minHeight: 40 }} onClick={onAddRooms}><Plus size={15} aria-hidden="true" />Add rooms to {type.name}</button></div>}
        </div>)}
    </section>
  )
}

export default function HospitalityRooms({ property, canManage }) {
  const [types, setTypes] = useState([])
  const [units, setUnits] = useState([])
  const [covers, setCovers] = useState({})
  const [total, setTotal] = useState(property.total_rooms ?? null)
  const [floors, setFloors] = useState(Array.isArray(property.floors) ? property.floors : [])
  const [loaded, setLoaded] = useState(false)
  const [panel, setPanel] = useState(null)     // { kind: 'type', type|null } | { kind: 'addRooms', typeId } | { kind: 'room', unit } | { kind: 'floors' } | { kind: 'photos' }
  const [query, setQuery] = useState('')
  const [floorFilter, setFloorFilter] = useState('')
  const [openMap, setOpenMap] = useState({})
  const [moreMap, setMoreMap] = useState({})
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
    getMedia(property.id).then((m) => setCovers(Object.fromEntries((m.types || []).map((t) => [t.id, t.photos?.[0]?.url || ''])))).catch(() => setCovers({}))
  }, [property.id])
  useEffect(() => { load() }, [load])

  const run = async (fn) => {
    setBusy(true); setErr(''); setNote('')
    try { await fn(); return true } catch (e) { setErr(hospError(e)); return false } finally { setBusy(false) }
  }
  const saveProperty = (patch, apply) => run(async () => { const r = await updateProperty(property.id, patch); apply(r) })

  const roomsOf = (id) => units.filter((u) => u.unit_type_id === id)
  const floorNames = [...new Set([...floors, ...units.map((u) => u.floor).filter(Boolean)])]
  const q = query.trim().toLowerCase()
  const filtering = !!(q || floorFilter)
  const match = (u) => (!q || String(u.number).toLowerCase().includes(q)) && (!floorFilter || (u.floor || '') === floorFilter)
  const { single, shared } = splitRoomTypes(types, units)      // ROOMS-FIX-1: a type with one room stays a type
  const firstOpenId = shared.find((t) => roomsOf(t.id).length > 0)?.id
  const isOpen = (t) => (filtering ? roomsOf(t.id).some(match) : (openMap[t.id] ?? t.id === firstOpenId))
  const shownShared = shared.filter((t) => !filtering || roomsOf(t.id).some(match))
  const shownSingle = single.filter((t) => !filtering || roomsOf(t.id).some(match))

  // A room that needs its own price or photos becomes a type of one room: bookings already price and count per type.
  const giveOwnType = (unit) => run(async () => {
    const from = types.find((t) => t.id === unit.unit_type_id)
    const t = await createUnitType(property.id, { name: unit.number, max_guests: from?.max_guests || 2, base_rate_kobo: Number(from?.base_rate_kobo || 0), description: from?.description || null })
    await updateUnit(unit.id, { unit_type_id: t.id })
    load()
    setPanel({ kind: 'type', type: t })
  }).then((ok) => { if (ok) setNote(`${unit.number} is now a room type of its own. Set its price, special prices and photos here.`) })

  if (!loaded) return <div style={{ color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>
  const typeOfPanel = panel?.kind === 'type' && panel.type ? (types.find((t) => t.id === panel.type.id) || panel.type) : null

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      {note && <div role="status" style={{ background: '#E8F7EF', border: '1px solid #BFE5CF', color: '#1F6F43', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{note}</div>}
      <CountCard created={units.length} total={total} canManage={canManage} busy={busy}
        onSaveTotal={(n) => saveProperty({ total_rooms: n }, (r) => setTotal(r.total_rooms ?? n))}
        onAddType={() => { setPanel({ kind: 'type', type: null }); setNote('') }} onPhotos={() => setPanel({ kind: 'photos' })} />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', color: ds.gray, fontSize: 14 }}>
        <b style={{ color: ds.dark, fontSize: 15 }}>Floors:</b> {floors.length ? floors.join(', ') : 'none yet'}
        {canManage && <button type="button" onClick={() => setPanel({ kind: 'floors' })} style={linkBtn}>Manage floors</button>}
      </div>

      {types.length === 0 ? (
        <section style={{ ...card, textAlign: 'center', padding: '36px 20px' }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: ds.dark }}>Add your first room type</div>
          <p style={{ color: ds.gray, margin: '6px auto 16px', maxWidth: 460 }}>A room type is a group of similar rooms with one price, like Standard, Deluxe or Premium. You will add the rooms next.</p>
          {canManage ? <button type="button" style={btnP} onClick={() => setPanel({ kind: 'type', type: null })}><Plus size={16} aria-hidden="true" />Add room type</button>
            : <p style={{ color: ds.gray, margin: 0 }}>Ask the owner or a manager to set up the rooms.</p>}
        </section>
      ) : (
        <>
          {units.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <div style={{ flex: '1 1 240px', maxWidth: 340 }}>
                <label style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }} htmlFor="rm-q">Search rooms by name</label>
                <input id="rm-q" style={inp} placeholder="Search rooms by name" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
              {floorNames.length > 0 && <button type="button" style={pill(!floorFilter)} onClick={() => setFloorFilter('')}>All floors</button>}
              {floorNames.map((f) => <button key={f} type="button" style={pill(floorFilter === f)} onClick={() => setFloorFilter(floorFilter === f ? '' : f)}>{f}</button>)}
            </div>)}
          {filtering && shownShared.length === 0 && shownSingle.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No rooms match.</p>}

          {shownShared.map((t) => {
            const all = roomsOf(t.id)
            return (
              <TypeBlock key={t.id} type={t} rooms={all.filter(match)} total={all.length} cover={covers[t.id]} open={isOpen(t)} showAll={!!moreMap[t.id]} filtering={filtering} canManage={canManage}
                onToggle={() => setOpenMap({ ...openMap, [t.id]: !isOpen(t) })} onMore={() => setMoreMap({ ...moreMap, [t.id]: true })}
                onEditType={() => { setPanel({ kind: 'type', type: t }); setNote('') }} onAddRooms={() => { setPanel({ kind: 'addRooms', typeId: t.id }); setNote('') }}
                onEditRoom={(u) => { setPanel({ kind: 'room', unit: u }); setNote('') }} />)
          })}

          {shownSingle.length > 0 && (
            <section style={{ ...card, padding: 18 }} aria-label="Individual rooms">
              <div style={{ fontSize: 18, fontWeight: 800, color: ds.dark }}>Individual rooms</div>
              <div style={{ color: ds.gray, fontSize: 14, margin: '2px 0 8px' }}>Rooms with their own price, photos and special prices. Each has a room type of its own behind the scenes.</div>
              {shownSingle.map((t) => {
                const u = roomsOf(t.id)[0]
                return (
                  <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
                    {covers[t.id] ? <img src={covers[t.id]} alt="" loading="lazy" style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 8 }} /> : <div style={{ width: 64, height: 48, borderRadius: 8, background: '#EEF1F6' }} />}
                    <div style={{ flex: '1 1 160px', minWidth: 0 }}><strong style={{ color: ds.dark, fontSize: 15.5 }}>{u.number}</strong><div style={{ color: ds.gray, fontSize: 13.5 }}>{u.floor || 'No floor'}{u.hk_status === 'out_of_service' ? ' · Out of service' : ''}</div></div>
                    <div style={{ flex: '0 1 140px', fontWeight: 800, color: ds.dark }}>{nairaShort(toNaira(t.base_rate_kobo))}<span style={{ color: ds.gray, fontSize: 13, fontWeight: 500 }}> a night</span></div>
                    <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setPanel({ kind: 'type', type: t }); setNote('') }}><Pencil size={15} aria-hidden="true" />{canManage ? 'Edit price and photos' : 'See price'}</button>
                    {canManage && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setPanel({ kind: 'room', unit: u }); setNote('') }}><Pencil size={15} aria-hidden="true" />Edit room</button>}
                  </div>)
              })}
            </section>)}
        </>)}

      {panel?.kind === 'type' && (
        <TypeDialog key={panel.type?.id || 'new'} type={typeOfPanel} roomCount={panel.type ? roomsOf(panel.type.id).length : 0} property={property} canManage={canManage} busy={busy} run={run}
          onClose={() => { setPanel(null); load() }}
          onSaved={(t, created) => { load(); if (created) { setNote(`${t.name} added. Now add its rooms.`); setPanel({ kind: 'addRooms', typeId: t.id }) } else { setNote('Saved.'); setPanel(null) } }}
          onCopied={(t) => { load(); setNote(`${t.name} created. Change its name and price, then add its rooms.`); setPanel({ kind: 'type', type: t }) }}
          onArchived={(t) => { load(); setNote(`${t.name} archived.`); setPanel(null) }} />)}
      {panel?.kind === 'addRooms' && canManage && (
        <AddRooms property={property} types={types} floors={floorNames} existing={units.map((u) => u.number)} created={units.length} total={total} busy={busy} run={run} presetType={panel.typeId}
          onClose={() => setPanel(null)} onDone={(msg) => { setPanel(null); setNote(msg); load() }} />)}
      {panel?.kind === 'room' && canManage && (
        <EditRoom key={panel.unit.id} unit={panel.unit} types={types} floors={floorNames} busy={busy} onClose={() => setPanel(null)}
          shared={roomsOf(panel.unit.unit_type_id).length > 1} onOwn={giveOwnType}
          onSave={(id, patch) => run(async () => { await updateUnit(id, patch); setPanel(null); load() }).then((ok) => { if (ok) setNote(patch.is_active === false ? 'Room removed from the list.' : 'Room saved.') })} />)}
      {panel?.kind === 'floors' && canManage && (
        <FloorsDialog floors={floors} busy={busy} onClose={() => setPanel(null)} onSave={(next) => saveProperty({ floors: next }, (r) => setFloors(r.floors || next))} />)}
      {panel?.kind === 'photos' && (
        <Dialog title="Hotel photos and video" onClose={() => setPanel(null)} wide>
          <div style={{ color: ds.gray, fontSize: 14 }}>The gallery at the top of your booking page. The first photo is the cover.</div>
          <ScopedMedia property={property} canManage={canManage} typeId="" title="Your property" />
        </Dialog>)}
    </div>
  )
}
