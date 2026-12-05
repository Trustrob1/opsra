/**
 * frontend/src/modules/hospitality/HospitalityRooms.jsx
 * HOSP-1 — room types with their nightly price, special-date prices, and the rooms themselves.
 * Managers change things; everyone else sees them.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import MediaManager from './MediaManager'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getMedia, getUnitTypes, createUnitType, updateUnitType, getRates, addRate, deleteRate, getUnits, createUnits,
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
    <div style={{ border: `1.5px solid ${open ? ds.teal : ds.border}`, borderRadius: 14, overflow: 'hidden', background: '#fff', display: 'flex', flexDirection: 'column' }}>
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

export default function HospitalityRooms({ property, canManage }) {
  const [types, setTypes] = useState([])
  const [units, setUnits] = useState([])
  const [err, setErr] = useState('')
  const [newType, setNewType] = useState({ name: '', max_guests: 2, rate_naira: '' })
  const [add, setAdd] = useState({ unit_type_id: '', mode: 'floor', prefix: '', start: 1, count: 4, floors: 1, per_floor: 4 })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [covers, setCovers] = useState({})
  const [openId, setOpenId] = useState('')

  const load = useCallback(() => {
    Promise.all([getUnitTypes(property.id), getUnits(property.id)])
      .then(([t, u]) => { setTypes(t); setUnits(u); setAdd((a) => ({ ...a, unit_type_id: a.unit_type_id || t[0]?.id || '' })) })
      .catch((e) => setErr(hospError(e)))
  }, [property.id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    getMedia(property.id).then((m) => setCovers(Object.fromEntries((m.types || []).map((t) => [t.id, t.photos?.[0]?.url || ''])))).catch(() => setCovers({}))
  }, [property.id])

  const run = async (fn) => {
    setBusy(true); setErr(''); setNote('')
    try { await fn() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const typeName = (id) => types.find((t) => t.id === id)?.name || ''

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <section style={card} aria-label="Room types and prices">
        <h3 style={h}>Room types and prices</h3>
        {types.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No room types yet.{canManage ? ' Add your first one below.' : ''}</p>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
          {types.map((t) => <TypeCard key={t.id} type={t} units={units} cover={covers[t.id]} open={openId === t.id} onToggle={() => setOpenId(openId === t.id ? '' : t.id)} canManage={canManage} onChanged={load} onError={setErr} />)}
        </div>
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

      <section style={card} aria-label="Rooms">
        <h3 style={h}>Rooms ({units.length})</h3>
        {units.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No rooms yet.</p>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {units.map((u) => (
            <span key={u.id} title={typeName(u.unit_type_id)} style={{ border: `1px solid ${ds.border}`, borderRadius: 8, padding: '6px 10px', fontSize: 14, color: ds.dark }}>
              {u.number} <span style={{ color: ds.gray, fontSize: 12.5 }}>{typeName(u.unit_type_id)}</span>
            </span>
          ))}
        </div>
        {canManage && types.length > 0 && (
          <div style={{ ...grid, marginTop: 14, paddingTop: 14, borderTop: `1px solid ${ds.border}` }}>
            <div><label style={lab} htmlFor="ar-t">Room type</label>
              <select id="ar-t" style={inp} value={add.unit_type_id} onChange={(e) => setAdd({ ...add, unit_type_id: e.target.value })}>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            <div><label style={lab} htmlFor="ar-m">Numbering</label>
              <select id="ar-m" style={inp} value={add.mode} onChange={(e) => setAdd({ ...add, mode: e.target.value })}>
                <option value="floor">By floor</option><option value="run">Running numbers</option></select></div>
            {add.mode === 'floor' ? (
              <>
                <div><label style={lab} htmlFor="ar-f">Floors</label>
                  <input id="ar-f" style={inp} type="number" min="1" max="99" value={add.floors} onChange={(e) => setAdd({ ...add, floors: e.target.value })} /></div>
                <div><label style={lab} htmlFor="ar-p">Rooms per floor</label>
                  <input id="ar-p" style={inp} type="number" min="1" max="99" value={add.per_floor} onChange={(e) => setAdd({ ...add, per_floor: e.target.value })} /></div>
              </>
            ) : (
              <>
                <div><label style={lab} htmlFor="ar-x">Letters before the number</label>
                  <input id="ar-x" style={inp} maxLength={10} value={add.prefix} onChange={(e) => setAdd({ ...add, prefix: e.target.value })} /></div>
                <div><label style={lab} htmlFor="ar-s">Start at</label>
                  <input id="ar-s" style={inp} type="number" min="0" value={add.start} onChange={(e) => setAdd({ ...add, start: e.target.value })} /></div>
                <div><label style={lab} htmlFor="ar-c">How many</label>
                  <input id="ar-c" style={inp} type="number" min="1" max="500" value={add.count} onChange={(e) => setAdd({ ...add, count: e.target.value })} /></div>
              </>
            )}
            <div><button type="button" style={disabled(btnP, busy || !add.unit_type_id)} disabled={busy || !add.unit_type_id}
              onClick={() => run(async () => {
                const body = add.mode === 'floor'
                  ? { unit_type_id: add.unit_type_id, floors: Number(add.floors) || 0, per_floor: Number(add.per_floor) || 0, prefix: add.prefix.trim() }
                  : { unit_type_id: add.unit_type_id, prefix: add.prefix.trim(), start: Number(add.start) || 0, count: Number(add.count) || 0 }
                const r = await createUnits(property.id, body)
                setNote(`Added ${r.created.length} room${r.created.length === 1 ? '' : 's'}${r.skipped.length ? `; ${r.skipped.length} already existed` : ''}.`)
                load()
              })}>Add rooms</button></div>
          </div>
        )}
        {note && <p role="status" style={{ margin: '10px 0 0', color: ds.tealDark, fontSize: 14 }}>{note}</p>}
      </section>
    </div>
  )
}
