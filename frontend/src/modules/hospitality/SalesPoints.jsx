/**
 * frontend/src/modules/hospitality/SalesPoints.jsx
 * POS-1 — Restaurant & Bar › Setup › Sales points: each place the hotel sells from, where its drinks and food are made
 * (the main bar / kitchen, or its own with its own stock place), who may sell there, and where room orders are made.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { MapPin, Martini, CookingPot, Plus, Pencil, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getSalesPoints, getMenu, createSection, updateSection, addPointPerson, setRoomOrders, hospError, hospErrorField } from '../../services/hospitality.service'
import { getLocations } from '../../services/inventory.service'
import { HAIR, BLUE_INK, BLUE_SOFT } from './toolbarStyles'

const tap = { minHeight: 44 }
const EMPTY = { name: '', drinks_source: 'main', bar_location_id: '', food_source: 'main', kitchen_location_id: '', staff_mode: 'all', staff_ids: [], sold_from_ids: [], screens_only_ids: [] }
const btnIcon = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }

function Choice({ name, value, current, onPick, title, sub, off }) {
  const on = value === current
  return (
    <label style={{ flex: 1, display: 'flex', gap: 9, alignItems: 'flex-start', padding: '10px 12px', border: `1.5px solid ${on ? ds.teal : ds.border}`, borderRadius: 10, background: on ? BLUE_SOFT : '#fff', cursor: off ? 'default' : 'pointer', fontSize: 14 }}>
      <input type="radio" name={name} checked={on} disabled={off} onChange={() => onPick(value)} style={{ marginTop: 3 }} />
      <span><b style={{ color: ds.dark }}>{title}</b>{sub && <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{sub}</span>}</span>
    </label>)
}

const JOB = { cashier: 'Cashier', waiter: 'Waiter', front_desk: 'Front desk', kitchen: 'Kitchen' }
const BLANK = { full_name: '', email: '', password: '', whatsapp_number: '', job: 'cashier', screens_only: true }

// SALES-LOGIN-1: a new Cashier or Waiter for this sales point, in one step: the login (same as Admin > Team), then ticked for the point.
function AddPerson({ point, onAdded, onCancel }) {
  const [n, setN] = useState(BLANK)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const set = (patch) => { setN((x) => ({ ...x, ...patch })); setErr(''); setField('') }
  const bad = (k) => (field === k ? { borderColor: '#C53030' } : {})
  const ready = n.full_name.trim().length >= 2 && n.email.trim() && n.password.length >= 8
  const go = async () => {
    setBusy(true); setErr(''); setField('')
    try {
      const body = { full_name: n.full_name.trim(), email: n.email.trim(), password: n.password, job: n.job, screens_only: n.job === 'cashier' && n.screens_only }
      if (n.whatsapp_number.trim()) body.whatsapp_number = n.whatsapp_number.trim()
      onAdded(await addPointPerson(point.id, body), body.screens_only)
    } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || '') } finally { setBusy(false) }
  }
  return (
    <div style={{ border: `2px solid ${ds.teal}`, borderRadius: 12, padding: 14, display: 'grid', gap: 10 }}>
      <b style={{ color: ds.dark, fontSize: 15 }}>Add someone new for {point.name}</b>
      <label style={lab}>Name<input style={{ ...inp, ...tap, ...bad('full_name') }} value={n.full_name} maxLength={80} onChange={(e) => set({ full_name: e.target.value })} /></label>
      <label style={lab}>Email<input style={{ ...inp, ...tap, ...bad('email') }} type="email" autoComplete="off" value={n.email} onChange={(e) => set({ email: e.target.value })} /></label>
      <label style={lab}>Password (at least 8 characters)<input style={{ ...inp, ...tap, ...bad('password') }} type="password" autoComplete="new-password" value={n.password} onChange={(e) => set({ password: e.target.value })} /></label>
      <label style={lab}>WhatsApp number (optional)<input style={{ ...inp, ...tap }} value={n.whatsapp_number} maxLength={30} onChange={(e) => set({ whatsapp_number: e.target.value })} /></label>
      <div><div style={{ ...lab, marginBottom: 4 }}>Job at {point.name}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Choice name="sp-job" value="cashier" current={n.job} onPick={(v) => set({ job: v })} title="Cashier" sub="Takes orders and payment" />
          <Choice name="sp-job" value="waiter" current={n.job} onPick={(v) => set({ job: v })} title="Waiter" sub="Takes orders, no money" />
        </div></div>
      {n.job === 'cashier' && (
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1.5px solid ${ds.border}`, borderRadius: 10, padding: '10px 12px', fontSize: 14, color: ds.dark }}>
          <input type="checkbox" checked={n.screens_only} onChange={(e) => set({ screens_only: e.target.checked })} style={{ marginTop: 3 }} />
          <span><b>Only this point's screens</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Hides Make a sale, Invoices, Stock, Menu and Tables.</span></span></label>)}
      <div style={{ color: ds.gray, fontSize: 13 }}>This makes the login the same way as Admin → Team: you give them the email and password.</div>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" style={disabled({ ...btnP, ...tap, flex: 1 }, busy || !ready)} disabled={busy || !ready} onClick={go}>{busy ? 'Adding…' : 'Add and tick for this point'}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onCancel}>Cancel</button>
      </div>
    </div>)
}

function Editor({ property, point, staff, locations, places, others, priced, onClose, onSaved, onPrices }) {
  const phone = useIsMobile()
  const store = places?.store || 'Main store'
  const [f, setF] = useState(() => ({ ...EMPTY, ...(point ? { ...point, bar_location_id: point.bar_location_id || '', kitchen_location_id: point.kitchen_location_id || '' } : {}) }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [people, setPeople] = useState(staff)                        // SALES-LOGIN-1: the staff list, plus anyone added here
  const [adding, setAdding] = useState(false)
  const [saved, setSaved] = useState(point?.screens_only_ids || [])   // what the server holds for "only this point's screens"
  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setErr(''); setField('') }
  const bad = (k) => (field === k ? { borderColor: '#C53030' } : {})
  const toggle = (id) => {
    const on = f.staff_ids.includes(id)
    set({ staff_ids: on ? f.staff_ids.filter((x) => x !== id) : [...f.staff_ids, id], screens_only_ids: on ? f.screens_only_ids.filter((x) => x !== id) : f.screens_only_ids })      // unticking drops the limit too
  }
  const toggleScreens = (id) => set({ screens_only_ids: f.screens_only_ids.includes(id) ? f.screens_only_ids.filter((x) => x !== id) : [...f.screens_only_ids, id] })
  const added = (p, limited) => {
    setPeople((l) => [...l, { id: p.id, name: p.name, job: p.job }])
    setF((x) => ({ ...x, staff_ids: [...x.staff_ids, p.id], screens_only_ids: limited ? [...x.screens_only_ids, p.id] : x.screens_only_ids }))
    if (limited) setSaved((l) => [...l, p.id])
    setAdding(false)
  }
  const toggleFrom = (id) => set({ sold_from_ids: f.sold_from_ids.includes(id) ? f.sold_from_ids.filter((x) => x !== id) : [...f.sold_from_ids, id] })   // SELL-FOR-1
  const save = async (extra) => {
    setBusy(true); setErr(''); setField('')
    const body = extra || {
      name: f.name.trim(), drinks_source: f.drinks_source, food_source: f.food_source, staff_mode: f.staff_mode, staff_ids: f.staff_ids,
      bar_location_id: f.drinks_source === 'own' ? f.bar_location_id || null : null,
      kitchen_location_id: f.food_source === 'own' ? f.kitchen_location_id || null : null,
    }
    // SELL-FOR-1: sent only when it changed, so a plain save never touches it
    if (!extra && [...f.sold_from_ids].sort().join() !== [...(point?.sold_from_ids || [])].sort().join()) body.sold_from_ids = f.sold_from_ids
    // SALES-LOGIN-1: the same, for the cashiers limited to this point's screens
    if (!extra && [...f.screens_only_ids].sort().join() !== [...saved].sort().join()) body.screens_only_ids = f.screens_only_ids
    try { if (point) await updateSection(point.id, body); else await createSection(property.id, body); onSaved() }
    catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || '') } finally { setBusy(false) }
  }
  const place = (idp, label, key) => (
    <div><label style={lab} htmlFor={idp}>{label}</label>
      <select id={idp} style={{ ...inp, ...tap, ...bad(key) }} value={f[key]} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="">Create “{`${f.name.trim() || 'New point'} ${key === 'bar_location_id' ? 'stock' : 'kitchen'}`}” when I save</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
      {!f[key] && <div style={{ color: ds.gray, fontSize: 13, marginTop: 4 }}>{key === 'bar_location_id' ? `Fill it with a move from the ${store}.` : 'Its own ingredients are kept there.'}</div>}</div>)
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 1, background: 'rgba(15,27,45,.45)', display: 'flex', justifyContent: 'flex-end', alignItems: phone ? 'flex-end' : 'stretch' }}>
      <div role="dialog" aria-modal="true" aria-label={point ? `Edit ${point.name}` : 'New sales point'} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
        style={{ background: '#fff', width: phone ? '100%' : 460, maxHeight: phone ? '92dvh' : '100%', overflowY: 'auto', boxSizing: 'border-box', borderRadius: phone ? '18px 18px 0 0' : 0, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{point ? point.name : 'New sales point'}</h2>
          <button type="button" style={{ ...btnG, ...btnIcon, minWidth: 44, minHeight: 44, padding: 0 }} aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>
        {err && <div style={errBox} role="alert">{err}</div>}
        <div><label style={lab} htmlFor="sp-name">Name</label>
          <input id="sp-name" style={{ ...inp, ...tap, ...bad('name') }} maxLength={40} placeholder="e.g. Lounge, Rooftop, Poolside" value={f.name} onChange={(e) => set({ name: e.target.value })} /></div>
        <div><div style={{ ...lab, marginBottom: 4 }}>Drinks and shop items</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Choice name="sp-drinks" value="main" current={f.drinks_source} onPick={(v) => set({ drinks_source: v })} title="Sells from a shared supply" sub={places?.bar ? `Sales come off ${places.bar}.` : 'Shares the main selling stock.'} />
            <Choice name="sp-drinks" value="own" current={f.drinks_source} onPick={(v) => set({ drinks_source: v })} title="Keeps its own supply" sub={`Topped up from the ${store}.`} />
          </div></div>
        {f.drinks_source === 'own' && place('sp-bar', 'Its supply is kept at', 'bar_location_id')}
        <div><div style={{ ...lab, marginBottom: 4 }}>Food</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Choice name="sp-food" value="main" current={f.food_source} onPick={(v) => set({ food_source: v })} title="Made in the main kitchen" sub="Orders go to its ticket screen." />
            <Choice name="sp-food" value="own" current={f.food_source} onPick={(v) => set({ food_source: v })} title="Has its own kitchen" sub="Own ingredients and ticket screen." />
          </div></div>
        {f.food_source === 'own' && place('sp-kit', 'Ingredients are kept at', 'kitchen_location_id')}
        <div><div style={{ ...lab, marginBottom: 4 }}>Who can sell here</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Choice name="sp-who" value="all" current={f.staff_mode} onPick={(v) => set({ staff_mode: v })} title="All staff" />
            <Choice name="sp-who" value="chosen" current={f.staff_mode} onPick={(v) => set({ staff_mode: v })} title="Only chosen staff" />
          </div></div>
        {f.staff_mode === 'chosen' && (
          <div style={{ border: `1px solid ${field === 'staff_ids' ? '#C53030' : ds.border}`, borderRadius: 10, padding: '4px 12px', maxHeight: 200, overflowY: 'auto' }}>
            {people.length === 0 && <div style={{ color: ds.gray, fontSize: 14, padding: '8px 0' }}>No staff with a front desk, cashier or kitchen role yet.</div>}
            {people.map((u) => (
              <div key={u.id} style={{ borderBottom: `1px solid ${ds.border}`, padding: '4px 0' }}>
                <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40, fontSize: 14, color: ds.dark }}>
                  <input type="checkbox" checked={f.staff_ids.includes(u.id)} onChange={() => toggle(u.id)} />
                  <span>{u.name}{u.job && <span style={{ color: ds.gray, fontSize: 12.5 }}> · {JOB[u.job] || u.job}</span>}</span></label>
                {u.job === 'cashier' && f.staff_ids.includes(u.id) && (
                  <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 32, marginLeft: 28, fontSize: 13, color: ds.gray }}>
                    <input type="checkbox" checked={f.screens_only_ids.includes(u.id)} onChange={() => toggleScreens(u.id)} />Only this point's screens</label>)}
              </div>))}
          </div>)}
        {f.staff_mode === 'chosen' && point && point.staff_mode === 'chosen' && !adding && (
          <button type="button" style={{ ...btnG, ...tap, justifySelf: 'start' }} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" />Add someone new for {point.name}</button>)}
        {f.staff_mode === 'chosen' && point && point.staff_mode === 'chosen' && adding && <AddPerson point={point} onAdded={added} onCancel={() => setAdding(false)} />}
        {f.staff_mode === 'chosen' && !(point && point.staff_mode === 'chosen') && <div style={{ color: ds.gray, fontSize: 13 }}>Save this point as Only chosen staff first, then you can add new people here.</div>}
        {f.staff_mode === 'chosen' && <div style={{ color: ds.gray, fontSize: 13 }}>People you choose see only the sales points they are chosen for, and take no room orders. Managers see everything.</div>}
        {others.length > 0 && (
          <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '10px 12px' }}>
            <div style={{ ...lab, marginBottom: 2 }}>Also ring up sales for {f.name.trim() || 'this point'} from other points</div>
            <div style={{ color: ds.gray, fontSize: 13, marginBottom: 4 }}>Staff of the points ticked here can open {f.name.trim() || 'its'} orders from their own screen. The sale still counts for {f.name.trim() || 'this point'}: its prices, its stock, its tickets.</div>
            {others.map((o) => (
              <label key={o.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40, fontSize: 14, color: ds.dark }}>
                <input type="checkbox" checked={f.sold_from_ids.includes(o.id)} onChange={() => toggleFrom(o.id)} />{o.name}</label>))}
          </div>)}
        {point && <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 14, color: ds.dark }}>{priced ? `${priced} item${priced === 1 ? '' : 's'} priced differently` : 'Uses the menu prices'}</span>
          <button type="button" style={{ ...btnG, ...btnIcon, minHeight: 40 }} onClick={onPrices}><Pencil size={15} aria-hidden="true" />Change prices on the Menu tab</button></div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 'auto', flexWrap: 'wrap' }}>
          <button type="button" style={disabled({ ...btnP, ...tap, flex: 1 }, busy || !f.name.trim())} disabled={busy || !f.name.trim()} onClick={() => save()}>{busy ? 'Saving…' : 'Save'}</button>
          {point && <button type="button" style={{ ...btnG, ...tap }} disabled={busy} onClick={() => save({ is_active: !point.is_active })}>{point.is_active ? 'Hide' : 'Show'}</button>}
          <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>)
}

export default function SalesPoints({ property, setErr, onPrices }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [locations, setLocations] = useState([])
  const [menu, setMenu] = useState([])
  const [edit, setEdit] = useState(null)          // null | 'new' | point
  const load = useCallback(() => { getSalesPoints(property.id).then(setData).catch((e) => setErr(hospError(e))) }, [property.id, setErr])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    getLocations().then((r) => setLocations((r?.locations || []).filter((l) => l.is_active !== false))).catch(() => setLocations([]))
    getMenu(property.id, true).then(setMenu).catch(() => setMenu([]))
  }, [property.id])
  if (!data) return <div style={{ color: ds.gray }}><Loading list /></div>
  const priced = (id) => menu.filter((m) => m.section_prices?.[id]).length
  const placeName = (id) => locations.find((l) => l.id === id)?.name
  const own = (p, key) => p[key] === 'own'
  const source = (p, kind) => {
    const isBar = kind === 'bar'
    const Icon = isBar ? Martini : CookingPot
    const mine = own(p, isBar ? 'drinks_source' : 'food_source')
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: ds.dark }}>
        <Icon size={15} aria-hidden="true" color={mine ? BLUE_INK : ds.gray} />
        {mine ? <><b style={{ color: BLUE_INK }}>{isBar ? 'Own supply' : 'Own kitchen'}</b><span style={{ color: ds.gray }}>{placeName(isBar ? p.bar_location_id : p.kitchen_location_id)}</span></> : isBar ? `Shared supply${data.places?.bar ? ` · ${data.places.bar}` : ''}` : 'Main kitchen'}
      </span>)
  }
  const roomChoice = (key, column, label, place) => {
    const options = data.points.filter((p) => p.is_active && p[column] === 'own')
    return (
      <div style={{ flex: 1, minWidth: 180 }}><label style={lab} htmlFor={`ro-${key}`}>{label}</label>
        <select id={`ro-${key}`} style={{ ...inp, ...tap }} value={(key === 'food_point_id' ? data.room_food_point_id : data.room_drinks_point_id) || ''}
          onChange={(e) => setRoomOrders(property.id, { food_point_id: data.room_food_point_id || null, drinks_point_id: data.room_drinks_point_id || null, [key]: e.target.value || null }).then(setData).catch((x) => setErr(hospError(x)))}>
          <option value="">Main {place}</option>{options.map((p) => <option key={p.id} value={p.id}>{p.name} {place}</option>)}</select></div>)
  }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '14px 16px', borderBottom: `1px solid ${ds.border}` }}>
          <div><b style={{ fontSize: 16, color: ds.dark }}>Sales points</b><div style={{ fontSize: 13, color: ds.gray }}>Each place you sell from, and where its orders are made.</div></div>
          <button type="button" style={{ ...btnP, ...btnIcon, ...tap }} onClick={() => setEdit('new')}><Plus size={16} aria-hidden="true" />Add sales point</button>
        </div>
        {data.points.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>No sales points yet. Add one for each place you sell from, such as the restaurant, the lounge or the rooftop. Without any, everything uses the menu prices and the main kitchen and bar.</p>}
        {data.points.map((p) => (
          <div key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', borderBottom: `1px solid ${HAIR}`, opacity: p.is_active ? 1 : 0.55 }}>
            <MapPin size={18} aria-hidden="true" color={ds.gray} />
            <div style={{ flex: '1 1 140px', minWidth: 0 }}><b style={{ color: ds.dark }}>{p.name}</b>
              <div style={{ fontSize: 12.5, color: ds.gray }}>{p.tables} table{p.tables === 1 ? '' : 's'} · {p.staff_mode === 'chosen' ? `${p.staff_ids.length} chosen staff` : 'All staff'}{(p.sold_from_ids || []).length ? ` · Also rung up from ${p.sold_from_ids.map((id) => data.points.find((x) => x.id === id)?.name).filter(Boolean).join(', ')}` : ''}{!p.is_active ? ' · Hidden' : ''}</div></div>
            <div style={{ flex: phone ? '1 1 100%' : '0 0 200px' }}>{source(p, 'bar')}</div>
            <div style={{ flex: phone ? '1 1 100%' : '0 0 200px' }}>{source(p, 'kitchen')}</div>
            <button type="button" style={{ ...btnG, ...btnIcon, minHeight: 40 }} onClick={() => setEdit(p)} aria-label={`Edit ${p.name}`}><Pencil size={15} aria-hidden="true" />Edit</button>
          </div>))}
      </div>
      {data.points.some((p) => p.drinks_source === 'own' || p.food_source === 'own') && (
        <div style={{ ...card, padding: 14 }}>
          <b style={{ color: ds.dark }}>Room orders</b>
          <div style={{ fontSize: 13, color: ds.gray, margin: '2px 0 8px' }}>Orders taken for a guest&apos;s room are made here.</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {roomChoice('food_point_id', 'food_source', 'Food comes from', 'kitchen')}
            {roomChoice('drinks_point_id', 'drinks_source', 'Drinks come from', 'bar')}
          </div>
        </div>)}
      {edit && <Editor key={edit.id || 'new'} property={property} point={edit === 'new' ? null : edit} staff={data.staff || []} locations={locations} places={data.places} others={data.points.filter((p) => p.id !== edit.id)} priced={edit === 'new' ? 0 : priced(edit.id)}
        onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} onPrices={onPrices} />}
    </div>)
}
