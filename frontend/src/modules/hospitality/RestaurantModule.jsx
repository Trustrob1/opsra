/**
 * frontend/src/modules/hospitality/RestaurantModule.jsx
 * HOSP-6a — Restaurant & Bar set-up: the menu with recipes (and portions left), the kitchen / bar / housekeeping stock
 * (ingredients, drinks, supplies with units and cost each) and tables.
 * HOSP-6b adds Orders (take an order, send it, pay or charge to a room) and Kitchen (tickets). Managers, front desk and cashiers take
 * orders; kitchen staff see tickets. Managers change the menu and tables; managers and the storekeeper add stock.
 */
import { useCallback, useEffect, useState } from 'react'
import { Settings, UtensilsCrossed, MapPin, Table2, ShoppingBag, History, ChefHat, Package, BarChart3, ArrowRightLeft } from 'lucide-react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { card, lab, inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { OrdersTab, KitchenTab } from './OrdersModule'
import TableCodes from './TableCodes'
import GuestCalls from './GuestCalls'
import OrderHistory from './OrderHistory'
import usePending from './usePending'
import SetupShell from './SetupShell'
import SalesPoints from './SalesPoints'
import { Badge } from './PendingBadge'
import { ExpiryPanel, PackFields } from './StockExtras'
import { StockReports, TrailPanel } from './StockReports'
import { packBody, packFromItem, emptyPack } from './stockPack'
import {
  getOverview, getProperties, uploadMenuPhoto, removeMenuPhoto, getStockItems, createStockItem, receiveStockItem, updateStockItem, archiveStockItem, restoreStockItem, getMenu, createMenuItem, updateMenuItem,
  getTables, createTable, updateTable, getSections, setSectionPrices, getSalesPoints, moveStock, hospError, hospErrorField, toKobo, toNaira,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const UNIT_CHOICES = { pcs: [['pcs', 'pieces']], g: [['kg', 'kg'], ['g', 'g']], ml: [['l', 'litres'], ['ml', 'ml']] }
const KIND_LABEL = { ingredient: 'Ingredient', drink: 'Drink', consumable: 'Housekeeping supply' }
const OUTLET_LABEL = { restaurant: 'Restaurant', bar: 'Bar', room_service: 'Room service' }
const STATUS_STYLE = { ok: ['#2F9E5B', '#CDEFD8'], low: ['#C47A00', '#FFF3CC'], out: ['#9B2C2C', '#FADADA'], untracked: [ds.gray, '#EEF0F3'] }
const num = (v, dec) => { const s = String(v).replace(dec ? /[^0-9.]/g : /[^0-9]/g, ''); const [a, ...r] = s.split('.'); return dec && r.length ? `${a}.${r.join('')}` : s }

function Chip({ status, children }) {
  const [fg, bg] = STATUS_STYLE[status] || STATUS_STYLE.untracked
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 12.5, padding: '3px 10px', borderRadius: 999 }}>{children}</span>
}

function Row({ children }) { return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>{children}</div> }

/* ------------------------------------------------------------------ stock */
function StockTab({ property, canStock, setErr }) {
  const [items, setItems] = useState(null)
  const [filter, setFilter] = useState('all')
  const [f, setF] = useState({ name: '', kind: 'ingredient', unit: 'g', qty: '', qtyUnit: 'kg', cost: '' })
  const [pk, setPk] = useState(emptyPack('g'))
  const [bump, setBump] = useState(0)
  const [addFor, setAddFor] = useState('')
  const [a, setA] = useState({ qty: '', unit: '', cost: '', expiry: '', ref: '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [view, setView] = useState('active')            // active | archived
  const [editId, setEditId] = useState('')
  const [ed, setEd] = useState({ name: '', kind: 'ingredient', unit: 'g' })
  const [edPk, setEdPk] = useState(emptyPack('g'))
  const [confirmId, setConfirmId] = useState('')
  const [trailFor, setTrailFor] = useState('')
  const [at, setAt] = useState('')                      // '' = main kitchen, bar and store; else a sales point with its own
  const [ownPoints, setOwnPoints] = useState([])
  const [moveFor, setMoveFor] = useState('')            // `${product_id}:to` | `${product_id}:back`
  const [mv, setMv] = useState({ qty: '', unit: '' })
  useEffect(() => { getSalesPoints(property.id).then((d) => setOwnPoints((d?.points || []).filter((p) => p.drinks_source === 'own' || p.food_source === 'own'))).catch(() => setOwnPoints([])) }, [property.id])
  const load = useCallback(() => { setItems(null); getStockItems(property.id, undefined, view === 'archived', at || null).then(setItems).catch((e) => setErr(hospError(e))) }, [property.id, setErr, view, at])
  useEffect(() => { load() }, [load])
  const run = async (fn, done) => { setBusy(true); setErr(''); setMsg(''); try { await fn(); done(); setBump((n) => n + 1); load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const setUnit = (unit) => { setF((x) => ({ ...x, unit, qtyUnit: UNIT_CHOICES[unit][0][0] })); setPk(emptyPack(unit)) }
  const setKind = (kind) => { setF((x) => ({ ...x, kind, ...(kind === 'drink' ? { unit: 'pcs', qtyUnit: 'pcs' } : {}) })); if (kind === 'drink') setPk(emptyPack('pcs')) }
  if (!items) return <div style={{ color: ds.gray }}>Loading…</div>
  const shown = items.filter((i) => i.kind !== 'consumable' && (filter === 'all' || i.kind === filter))
  const missing = [...new Set(items.filter((i) => !i.place_set).map((i) => i.place))]
  const cu = UNIT_CHOICES[f.unit]
  const point = ownPoints.find((p) => p.id === at)
  const unitsFor = (i) => [...(i.pack_size ? [['pack', `${i.pack_name} of ${i.pack_size}`]] : []), ...UNIT_CHOICES[i.unit]]
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ color: ds.gray, fontSize: 14 }}>Ingredients are kept in the kitchen, drinks at the bar, supplies in the housekeeping store. Set those places in Home › Setup › Hotel settings. These items are never for sale.</div>
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      {ownPoints.length > 0 && (
        <div role="group" aria-label="Where the stock is kept" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[{ id: '', name: 'Main kitchen and bar' }, ...ownPoints].map((p) => (
            <button key={p.id || 'main'} type="button" aria-pressed={at === p.id} style={{ ...pill(at === p.id), display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={() => { setAt(p.id); setView('active'); setAddFor(''); setMoveFor(''); setEditId(''); setConfirmId(''); setTrailFor(''); setMsg('') }}><MapPin size={14} aria-hidden="true" />{p.name}</button>))}
        </div>)}
      {point && <div style={{ color: ds.gray, fontSize: 14 }}>What {point.name} keeps itself. Move stock here from the main bar or kitchen, or add a delivery straight to it.</div>}
      {view === 'active' && !at && <ExpiryPanel property={property} canStock={canStock} setErr={setErr} refreshKey={bump} onChanged={load} />}
      {canStock && !at && (
        <div style={{ ...card, padding: 14 }}>
          <div style={{ ...lab, marginBottom: 8 }}>New stock item</div>
          <Row>
            <div style={{ flex: 2, minWidth: 170 }}><label style={lab} htmlFor="si-name">Name</label>
              <input id="si-name" style={{ ...inp, ...tap }} maxLength={80} placeholder="e.g. Rice, Star beer" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div style={{ minWidth: 150 }}><label style={lab} htmlFor="si-kind">Type</label>
              <select id="si-kind" style={{ ...inp, ...tap }} value={f.kind} onChange={(e) => setKind(e.target.value)}>
                <option value="ingredient">Ingredient (kitchen)</option><option value="drink">Drink (bar)</option></select></div>
            <div style={{ minWidth: 150 }}><label style={lab} htmlFor="si-unit">Counted in</label>
              <select id="si-unit" style={{ ...inp, ...tap }} value={f.unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="pcs">Pieces</option><option value="g">Weight (kg / g)</option><option value="ml">Volume (L / ml)</option></select></div>
          </Row>
          <PackFields idp="si" unit={f.unit} value={pk} onChange={setPk} />
          <Row>
            <div style={{ width: 130, marginTop: 8 }}><label style={lab} htmlFor="si-qty">Starting stock</label>
              <input id="si-qty" inputMode="decimal" style={{ ...inp, ...tap }} placeholder="0" value={f.qty} onChange={(e) => setF({ ...f, qty: num(e.target.value, true) })} /></div>
            <div style={{ width: 110, marginTop: 8 }}><label style={lab} htmlFor="si-qu">Unit</label>
              <select id="si-qu" style={{ ...inp, ...tap }} value={f.qtyUnit} onChange={(e) => setF({ ...f, qtyUnit: e.target.value })}>{cu.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div style={{ width: 170, marginTop: 8 }}><label style={lab} htmlFor="si-cost">Cost each (₦ per {cu.find(([v]) => v === f.qtyUnit)?.[1] || 'piece'})</label>
              <input id="si-cost" inputMode="decimal" style={{ ...inp, ...tap }} placeholder="optional" value={f.cost} onChange={(e) => setF({ ...f, cost: num(e.target.value, true) })} /></div>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim())} disabled={busy || !f.name.trim()}
              onClick={() => run(() => createStockItem(property.id, { name: f.name.trim(), kind: f.kind, unit: f.unit, ...packBody(pk), ...(Number(f.qty) > 0 ? { quantity: f.qty, quantity_unit: f.qtyUnit } : {}), ...(f.cost ? { unit_cost: f.cost, cost_unit: f.qtyUnit } : {}) }),
                () => { setMsg(`${f.name.trim()} added.`); setF({ ...f, name: '', qty: '', cost: '' }) })}>Add item</button>
          </Row>
        </div>)}
      {missing.length > 0 && <div style={{ color: '#9A4B00', fontSize: 14 }}>Choose the {missing.join(' and ')} stock place in settings to see and add stock there.</div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {[['all', 'All'], ['ingredient', 'Ingredients'], ['drink', 'Drinks']].map(([k, v]) => (
          <button key={k} type="button" aria-pressed={filter === k} style={{ ...pill(filter === k) }} onClick={() => setFilter(k)}>{v}</button>))}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {!at && [['active', 'In use'], ['archived', 'Archived']].map(([k, v]) => (
          <button key={k} type="button" aria-pressed={view === k} style={{ ...pill(view === k) }} onClick={() => { setView(k); setEditId(''); setConfirmId('') }}>{v}</button>))}
      </div>
      {shown.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>{view === 'archived' ? 'No archived items.' : 'Nothing here yet.'}</p> : shown.map((i) => (
        <div key={i.product_id} style={{ ...card, padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div><strong style={{ color: ds.dark }}>{i.label}</strong> <span style={{ color: ds.gray, fontSize: 13 }}>· {KIND_LABEL[i.kind]}</span></div>
            <span style={{ color: ds.dark, fontWeight: 600 }}>{i.on_hand === null ? '—' : `${i.on_hand_label || 0}${i.unit === 'pcs' ? ' pcs' : ''}`}</span>
          </div>
          {(i.pack_size || i.next_expiry) && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 4 }}>
            {i.pack_size && i.packs !== null && `${i.packs} ${i.pack_name}${i.packs === 1 || /s$/i.test(i.pack_name) ? '' : 's'}${i.loose ? ` + ${i.loose}` : ''} (${i.pack_size} each)`}
            {i.pack_size && i.next_expiry && ' · '}{i.next_expiry && `next expiry ${i.next_expiry}`}</div>}
          {canStock && !at && i.place_set && trailFor !== i.product_id && <div style={{ marginTop: 8 }}><button type="button" style={{ ...btnG, minHeight: 36, fontSize: 13 }} onClick={() => setTrailFor(i.product_id)}>Where it went</button></div>}
          {trailFor === i.product_id && <TrailPanel property={property} item={i} setErr={setErr} onClose={() => setTrailFor('')} />}
          {canStock && view === 'archived' && (
            <div style={{ marginTop: 10 }}><button type="button" style={{ ...btnG, minHeight: 40 }} disabled={busy}
              onClick={() => run(() => restoreStockItem(i.product_id), () => setMsg(`${i.label} is back in use.`))}>Restore</button></div>)}
          {canStock && view === 'active' && editId === i.product_id && (
            <div style={{ marginTop: 10 }}><Row>
              <div style={{ flex: 2, minWidth: 170 }}><label style={lab} htmlFor={`en-${i.product_id}`}>Name</label>
                <input id={`en-${i.product_id}`} style={{ ...inp, ...tap }} maxLength={80} value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></div>
              <div style={{ minWidth: 150 }}><label style={lab} htmlFor={`ek-${i.product_id}`}>Type</label>
                <select id={`ek-${i.product_id}`} style={{ ...inp, ...tap }} value={ed.kind} onChange={(e) => setEd({ ...ed, kind: e.target.value })}>
                  <option value="ingredient">Ingredient (kitchen)</option><option value="drink">Drink (bar)</option></select></div>
              <div style={{ minWidth: 150 }}><label style={lab} htmlFor={`eu-${i.product_id}`}>Counted in</label>
                <select id={`eu-${i.product_id}`} style={{ ...inp, ...tap }} value={ed.unit} onChange={(e) => setEd({ ...ed, unit: e.target.value })}>
                  <option value="pcs">Pieces</option><option value="g">Weight (kg / g)</option><option value="ml">Volume (L / ml)</option></select></div>
            </Row>
            <PackFields idp={`e-${i.product_id}`} unit={ed.unit} value={edPk} onChange={setEdPk} />
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" style={disabled({ ...btnP, ...tap }, busy || !ed.name.trim())} disabled={busy || !ed.name.trim()}
                onClick={() => run(() => updateStockItem(i.product_id, { name: ed.name.trim(), kind: ed.kind, unit: ed.unit, ...packBody(edPk) }), () => { setMsg('Saved.'); setEditId('') })}>Save</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setEditId('')}>Cancel</button></div>
            <div style={{ color: ds.gray, fontSize: 13, marginTop: 6 }}>You can always rename. The type and unit can change only until the item has had stock added or is used in a recipe.</div></div>)}
          {canStock && view === 'active' && confirmId === i.product_id && (
            <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ color: ds.dark, fontSize: 14, flex: '1 1 240px' }}>Archive {i.label}? It leaves your lists and can't be used in recipes. Its stock history stays, and you can restore it later.</span>
              <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={busy}
                onClick={() => run(() => archiveStockItem(i.product_id), () => { setMsg(`${i.label} was archived.`); setConfirmId('') })}>Archive</button>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setConfirmId('')}>Keep</button>
            </div>)}
          {canStock && view === 'active' && i.place_set && editId !== i.product_id && confirmId !== i.product_id && (addFor === i.product_id ? (
            <div style={{ marginTop: 10 }}><Row>
              <div style={{ width: 130 }}><label style={lab} htmlFor={`ra-${i.product_id}`}>How many received</label>
                <input id={`ra-${i.product_id}`} inputMode="decimal" style={{ ...inp, ...tap }} value={a.qty} onChange={(e) => setA({ ...a, qty: num(e.target.value, true) })} /></div>
              <div style={{ width: 110 }}><label style={lab} htmlFor={`ru-${i.product_id}`}>Unit</label>
                <select id={`ru-${i.product_id}`} style={{ ...inp, ...tap }} value={a.unit} onChange={(e) => setA({ ...a, unit: e.target.value })}>{[...(i.pack_size ? [['pack', `${i.pack_name} of ${i.pack_size}`]] : []), ...UNIT_CHOICES[i.unit]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
              <div style={{ width: 170 }}><label style={lab} htmlFor={`rc-${i.product_id}`}>Cost each (₦ per {a.unit === 'pack' ? i.pack_name : UNIT_CHOICES[i.unit].find(([v]) => v === a.unit)?.[1]})</label>
                <input id={`rc-${i.product_id}`} inputMode="decimal" style={{ ...inp, ...tap }} placeholder="optional" value={a.cost} onChange={(e) => setA({ ...a, cost: num(e.target.value, true) })} /></div>
              {i.track_expiry && <div style={{ width: 160 }}><label style={lab} htmlFor={`rx-${i.product_id}`}>Expiry date</label>
                <input id={`rx-${i.product_id}`} type="date" style={{ ...inp, ...tap }} value={a.expiry} onChange={(e) => setA({ ...a, expiry: e.target.value })} /></div>}
              {i.track_expiry && <div style={{ width: 140 }}><label style={lab} htmlFor={`rb-${i.product_id}`}>Batch no. (optional)</label>
                <input id={`rb-${i.product_id}`} style={{ ...inp, ...tap }} maxLength={60} value={a.ref} onChange={(e) => setA({ ...a, ref: e.target.value })} /></div>}
              <button type="button" style={disabled({ ...btnP, ...tap }, busy || !Number(a.qty) || (i.track_expiry && !a.expiry))} disabled={busy || !Number(a.qty) || (i.track_expiry && !a.expiry)}
                onClick={() => run(() => receiveStockItem(property.id, { ...(at ? { point_id: at } : {}), product_id: i.product_id, quantity: a.qty, unit: a.unit, ...(a.cost ? { unit_cost: a.cost, cost_unit: a.unit } : {}), ...(i.track_expiry ? { expiry_date: a.expiry, ...(a.ref.trim() ? { batch_ref: a.ref.trim() } : {}) } : {}) }),
                  () => { setMsg(`Added ${a.qty} ${a.unit === 'pack' ? i.pack_name : a.unit} to ${i.label}.`); setAddFor('') })}>Add stock</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setAddFor('')}>Cancel</button>
            </Row></div>
          ) : <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setAddFor(i.product_id); setA({ qty: '', unit: i.pack_size ? 'pack' : UNIT_CHOICES[i.unit][0][0], cost: '', expiry: '', ref: '' }) }}>Add stock</button>
            {at ? ['to', 'back'].map((dir) => (
              <button key={dir} type="button" style={{ ...btnG, minHeight: 40, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={() => { setMoveFor(`${i.product_id}:${dir}`); setMv({ qty: '', unit: unitsFor(i)[0][0] }) }}><ArrowRightLeft size={15} aria-hidden="true" />{dir === 'to' ? `Move from main ${i.kind === 'drink' ? 'bar' : 'kitchen'}` : 'Send back'}</button>)) : <>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setEditId(i.product_id); setEd({ name: i.label, kind: i.kind, unit: i.unit }); setEdPk(packFromItem(i, i.unit)); setConfirmId('') }}>Edit</button>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setConfirmId(i.product_id); setEditId('') }}>Archive</button></>}</div>)}
          {at && canStock && moveFor.startsWith(`${i.product_id}:`) && (
            <div style={{ marginTop: 10 }}><Row>
              <div style={{ width: 140 }}><label style={lab} htmlFor={`mq-${i.product_id}`}>{moveFor.endsWith(':to') ? 'How many to move here' : 'How many to send back'}</label>
                <input id={`mq-${i.product_id}`} inputMode="decimal" style={{ ...inp, ...tap }} value={mv.qty} onChange={(e) => setMv({ ...mv, qty: num(e.target.value, true) })} /></div>
              <div style={{ width: 130 }}><label style={lab} htmlFor={`mu-${i.product_id}`}>Unit</label>
                <select id={`mu-${i.product_id}`} style={{ ...inp, ...tap }} value={mv.unit} onChange={(e) => setMv({ ...mv, unit: e.target.value })}>{unitsFor(i).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
              <button type="button" style={disabled({ ...btnP, ...tap }, busy || !Number(mv.qty))} disabled={busy || !Number(mv.qty)}
                onClick={() => { const back = moveFor.endsWith(':back'); run(() => moveStock(property.id, { point_id: at, product_id: i.product_id, quantity: mv.qty, unit: mv.unit, back }), () => { setMsg(`Moved ${mv.qty} ${mv.unit === 'pack' ? i.pack_name : mv.unit} of ${i.label} ${back ? `back from ${point?.name}` : `to ${point?.name}`}.`); setMoveFor('') }) }}>Move</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setMoveFor('')}>Cancel</button>
            </Row></div>)}
          {canStock && view === 'active' && !i.place_set && editId !== i.product_id && confirmId !== i.product_id && (
            <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setEditId(i.product_id); setEd({ name: i.label, kind: i.kind, unit: i.unit }); setEdPk(packFromItem(i, i.unit)); setConfirmId('') }}>Edit</button>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setConfirmId(i.product_id); setEditId('') }}>Archive</button></div>)}
        </div>))}
    </div>
  )
}

/* ------------------------------------------------------------------ menu */
function RecipeEditor({ lines, setLines, options }) {
  const [pick, setPick] = useState('')
  const left = options.filter((o) => !lines.some((l) => l.product_id === o.product_id))
  const setL = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const add = () => {
    const o = options.find((x) => x.product_id === pick)
    if (!o) return
    setLines([...lines, { product_id: o.product_id, label: o.label, base: o.unit, quantity: '', unit: UNIT_CHOICES[o.unit][0][0] }])
    setPick('')
  }
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {lines.map((l, i) => (
        <div key={l.product_id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, color: ds.dark, fontSize: 15 }}>{l.label}</span>
          <input aria-label={`Amount of ${l.label}`} inputMode="decimal" style={{ ...inp, ...tap, width: 90, textAlign: 'right' }} value={l.quantity} onChange={(e) => setL(i, 'quantity', num(e.target.value, true))} />
          <select aria-label={`Unit for ${l.label}`} style={{ ...inp, ...tap, width: 100 }} value={l.unit} onChange={(e) => setL(i, 'unit', e.target.value)}>{UNIT_CHOICES[l.base].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          <button type="button" aria-label={`Remove ${l.label}`} style={{ ...btnG, ...tap }} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>
        </div>))}
      {lines.length === 0 && <span style={{ color: ds.gray, fontSize: 14 }}>No ingredients. Without any, the dish takes nothing out of stock.</span>}
      {options.length === 0 ? <span style={{ color: ds.gray, fontSize: 14 }}>Add ingredients or drinks on the Stock tab first.</span> : left.length > 0 && (
        <div style={{ display: 'flex', gap: 8 }}>
          <select aria-label="Add an ingredient" style={{ ...inp, ...tap, flex: 1 }} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add an ingredient or drink…</option>{left.map((o) => <option key={o.product_id} value={o.product_id}>{o.label}</option>)}</select>
          <button type="button" style={{ ...btnG, ...tap }} disabled={!pick} onClick={add}>Add</button>
        </div>)}
    </div>
  )
}

function MenuForm({ property, item, options, onDone, onCancel, setErr }) {
  const [f, setF] = useState(() => ({
    name: item?.name || '', category: item?.category || '', outlet: item?.outlet || 'restaurant', price: item ? String(toNaira(item.price_kobo)) : '',
    lines: (item?.recipe || []).map((r) => ({ product_id: r.product_id, label: r.label, base: r.unit, quantity: r.unit === 'pcs' ? String(r.quantity) : String(r.quantity / (r.quantity >= 1000 ? 1000 : 1)), unit: r.unit === 'pcs' ? 'pcs' : r.quantity >= 1000 ? (r.unit === 'g' ? 'kg' : 'l') : r.unit })),
  }))
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setErr(''); setField('')
    const body = { name: f.name.trim(), category: f.category.trim() || null, outlet: f.outlet, price_kobo: toKobo(f.price),
      recipe: f.lines.filter((l) => Number(l.quantity) > 0).map((l) => ({ product_id: l.product_id, quantity: l.quantity, unit: l.unit })) }
    try { if (item) await updateMenuItem(item.id, body); else await createMenuItem(property.id, body); onDone() } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || '') } finally { setBusy(false) }
  }
  return (
    <div style={{ ...card, padding: 14, display: 'grid', gap: 10 }}>
      <div style={lab}>{item ? 'Edit menu item' : 'New menu item'}</div>
      <Row>
        <div style={{ flex: 2, minWidth: 170 }}><label style={lab} htmlFor="mi-name">Name</label>
          <input id="mi-name" style={{ ...inp, ...tap, ...(field === 'name' ? { borderColor: '#C53030' } : {}) }} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div style={{ minWidth: 150 }}><label style={lab} htmlFor="mi-out">Sold at</label>
          <select id="mi-out" style={{ ...inp, ...tap }} value={f.outlet} onChange={(e) => setF({ ...f, outlet: e.target.value })}>{Object.entries(OUTLET_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      </Row>
      <Row>
        <div style={{ flex: 1, minWidth: 150 }}><label style={lab} htmlFor="mi-cat">Category (optional)</label>
          <input id="mi-cat" style={{ ...inp, ...tap }} maxLength={40} placeholder="e.g. Mains, Soft drinks" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></div>
        <div style={{ width: 160 }}><label style={lab} htmlFor="mi-price">Price (₦)</label>
          <input id="mi-price" inputMode="decimal" style={{ ...inp, ...tap }} value={f.price} onChange={(e) => setF({ ...f, price: num(e.target.value, true) })} /></div>
      </Row>
      <div><div style={{ ...lab, marginBottom: 6 }}>What one portion uses</div>
        <RecipeEditor lines={f.lines} setLines={(lines) => setF({ ...f, lines })} options={options} /></div>
      <Row>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim())} disabled={busy || !f.name.trim()} onClick={save}>{busy ? 'Saving…' : item ? 'Save changes' : 'Add to menu'}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onCancel}>Back</button>
      </Row>
    </div>
  )
}

function MenuTab({ property, canManage, setErr }) {
  const [menu, setMenu] = useState(null)
  const [options, setOptions] = useState([])
  const [edit, setEdit] = useState(null)   // null | 'new' | item
  const [sections, setSections] = useState([])
  const [priceFor, setPriceFor] = useState('')
  const [draft, setDraft] = useState({})
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    getSections(property.id).then(setSections).catch(() => setSections([]))
    getMenu(property.id, true).then(setMenu).catch((e) => setErr(hospError(e)))
    getStockItems(property.id).then((r) => setOptions(r.filter((i) => i.kind !== 'consumable'))).catch(() => {})
  }, [property.id, setErr])
  useEffect(() => { load() }, [load])
  if (!menu) return <div style={{ color: ds.gray }}>Loading…</div>
  if (edit) return <MenuForm key={edit.id || 'new'} property={property} item={edit === 'new' ? null : edit} options={options} setErr={setErr} onCancel={() => setEdit(null)} onDone={() => { setEdit(null); load() }} />
  const hide = (m) => updateMenuItem(m.id, { is_active: !m.is_active }).then(load).catch((e) => setErr(hospError(e)))
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {canManage && <div><button type="button" style={{ ...btnP, ...tap }} onClick={() => setEdit('new')}>Add menu item</button></div>}
      {menu.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>The menu is empty.</p>}
      {Object.keys(OUTLET_LABEL).map((o) => {
        const rows = menu.filter((m) => m.outlet === o)
        return rows.length === 0 ? null : (
          <div key={o} style={{ display: 'grid', gap: 8 }}>
            <div style={{ ...lab }}>{OUTLET_LABEL[o]}</div>
            {rows.map((m) => (
              <div key={m.id} style={{ ...card, padding: 14, opacity: m.is_active ? 1 : 0.55 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
                    {m.photo
                      ? <img src={m.photo} alt={m.name} loading="lazy" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 10, flex: '0 0 64px' }} />
                      : <div aria-hidden="true" style={{ width: 64, height: 64, flex: '0 0 64px', borderRadius: 10, background: '#EEF1F6', color: ds.gray, fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>No photo</div>}
                    <div><strong style={{ color: ds.dark }}>{m.name}</strong>{m.category && <span style={{ color: ds.gray, fontSize: 13 }}> · {m.category}</span>}{!m.is_active && <span style={{ color: ds.gray, fontSize: 13 }}> · Hidden</span>}</div>
                  </div>
                  <strong style={{ color: ds.dark }}>{naira(toNaira(m.price_kobo))}</strong>
                </div>
                {sections.some((x) => m.section_prices?.[x.id]) && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 4 }}>
                  {sections.filter((x) => m.section_prices?.[x.id]).map((x) => `${x.name}: ${m.section_prices[x.id].not_sold ? 'not sold' : naira(toNaira(m.section_prices[x.id].price_kobo))}`).join(' · ')}</div>}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6, color: ds.gray, fontSize: 13.5 }}>
                  <Chip status={m.stock_status}>{m.stock_status === 'untracked' ? 'Stock not tracked' : m.stock_status === 'out' ? `Out of ${m.limited_by || 'stock'}` : m.stock_status === 'low' ? `Low: ${m.portions} left (${m.limited_by})` : `${m.portions} portions`}</Chip>
                  {m.recipe.length > 0 && <span>{m.recipe.map((r) => `${r.label} ${r.quantity_label}`).join(' · ')}</span>}
                </div>
                {canManage && <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setEdit(m)}>Edit</button>
                  {sections.length > 0 && <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => {
                    setPriceFor(priceFor === m.id ? '' : m.id)
                    setDraft(Object.fromEntries(sections.map((x) => { const o = m.section_prices?.[x.id]; return [x.id, { price: o && !o.not_sold && o.price_kobo != null ? String(toNaira(o.price_kobo)) : '', notSold: !!o?.not_sold }] })))
                  }}>Prices by sales point</button>}
                  <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => hide(m)}>{m.is_active ? 'Hide' : 'Show'}</button>
                  <label style={{ ...btnG, minHeight: 40, display: 'inline-flex', alignItems: 'center', position: 'relative', cursor: busy ? 'wait' : 'pointer' }}>
                    {m.photo ? 'Change photo' : 'Add photo'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0]; e.target.value = ''
                        if (!f) return
                        setBusy(true); setErr('')
                        try { await uploadMenuPhoto(m.id, f); load() } catch (er) { setErr(hospError(er)) } finally { setBusy(false) }
                      }} />
                  </label>
                  {m.photo && <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={busy} onClick={() => { setBusy(true); removeMenuPhoto(m.id).then(load).catch((er) => setErr(hospError(er))).finally(() => setBusy(false)) }}>Remove photo</button>}
                </div>}
                {canManage && priceFor === m.id && (
                  <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
                    <div style={{ color: ds.gray, fontSize: 13.5 }}>Leave a price empty to use the normal price ({naira(toNaira(m.price_kobo))}).</div>
                    {sections.map((x) => (
                      <div key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ width: 130, color: ds.dark }}>{x.name}</span>
                        <input aria-label={`${m.name} price in ${x.name}`} inputMode="decimal" style={{ ...inp, ...tap, width: 150 }} placeholder="Normal price" disabled={draft[x.id]?.notSold}
                          value={draft[x.id]?.price || ''} onChange={(e) => setDraft({ ...draft, [x.id]: { ...draft[x.id], price: e.target.value.replace(/[^0-9.]/g, '') } })} />
                        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, color: ds.dark }}>
                          <input type="checkbox" checked={!!draft[x.id]?.notSold} onChange={(e) => setDraft({ ...draft, [x.id]: { ...draft[x.id], notSold: e.target.checked } })} />Not sold here</label>
                      </div>))}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy}
                        onClick={async () => {
                          setBusy(true); setErr('')
                          try {
                            await setSectionPrices(m.id, sections.map((x) => ({ section_id: x.id, price_kobo: draft[x.id]?.notSold || !draft[x.id]?.price ? null : toKobo(draft[x.id].price), not_sold: !!draft[x.id]?.notSold })))
                            setPriceFor(''); load()
                          } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
                        }}>Save prices</button>
                      <button type="button" style={{ ...btnG, ...tap }} onClick={() => setPriceFor('')}>Cancel</button>
                    </div>
                  </div>)}
              </div>))}
          </div>)
      })}
    </div>
  )
}

/* ------------------------------------------------------------------ tables */
function TablesTab({ property, canManage, setErr }) {
  const [rows, setRows] = useState(null)
  const [f, setF] = useState({ name: '', area: '', section_id: '', seats: '' })
  const [sections, setSections] = useState([])
  const [busy, setBusy] = useState(false)
  useEffect(() => { getSections(property.id).then(setSections).catch(() => setSections([])) }, [property.id])
  const load = useCallback(() => { getTables(property.id, true).then(setRows).catch((e) => setErr(hospError(e))) }, [property.id, setErr])
  useEffect(() => { load() }, [load])
  const run = async (fn, done) => { setBusy(true); setErr(''); try { await fn(); if (done) done(); load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  if (!rows) return <div style={{ color: ds.gray }}>Loading…</div>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {canManage && (
        <div style={{ ...card, padding: 14 }}>
          <div style={{ ...lab, marginBottom: 8 }}>New table</div>
          <Row>
            <div style={{ width: 130 }}><label style={lab} htmlFor="tb-name">Name</label><input id="tb-name" style={{ ...inp, ...tap }} maxLength={40} placeholder="T1" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            {sections.length > 0
              ? <div style={{ flex: 1, minWidth: 140 }}><label style={lab} htmlFor="tb-section">Sales point (optional)</label>
                <select id="tb-section" style={{ ...inp, ...tap }} value={f.section_id} onChange={(e) => setF({ ...f, section_id: e.target.value })}>
                  <option value="">None</option>{sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
              : <div style={{ flex: 1, minWidth: 140 }}><label style={lab} htmlFor="tb-area">Area (optional)</label><input id="tb-area" style={{ ...inp, ...tap }} maxLength={40} placeholder="Terrace, Bar" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} /></div>}
            <div style={{ width: 100 }}><label style={lab} htmlFor="tb-seats">Seats</label><input id="tb-seats" inputMode="numeric" style={{ ...inp, ...tap }} value={f.seats} onChange={(e) => setF({ ...f, seats: num(e.target.value) })} /></div>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim())} disabled={busy || !f.name.trim()}
              onClick={() => run(() => createTable(property.id, { name: f.name.trim(), ...(f.section_id ? { section_id: f.section_id } : { area: f.area.trim() || null }), seats: f.seats ? Number(f.seats) : null }), () => setF({ name: '', area: '', section_id: '', seats: '' }))}>Add table</button>
          </Row>
        </div>)}
      {rows.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No tables yet.</p>}
      {rows.map((t) => (
        <div key={t.id} style={{ ...card, padding: 14, opacity: t.is_active ? 1 : 0.55, display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div><strong style={{ color: ds.dark }}>{t.name}</strong><span style={{ color: ds.gray, fontSize: 13.5 }}>{t.section_name ? ` · ${t.section_name}` : ''}{t.seats ? ` · ${t.seats} seats` : ''}{!t.is_active ? ' · Hidden' : ''}</span></div>
          {canManage && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {sections.length > 0 && <select aria-label={`Sales point for ${t.name}`} style={{ ...inp, minHeight: 40, width: 'auto' }} value={t.section_id || ''} onChange={(e) => run(() => updateTable(t.id, { section_id: e.target.value || null }))}>
              <option value="">No sales point</option>{sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
            <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => run(() => updateTable(t.id, { is_active: !t.is_active }))}>{t.is_active ? 'Hide' : 'Show'}</button></div>}
        </div>))}
      {canManage && rows.length > 0 && <TableCodes property={property} setErr={setErr} />}
    </div>
  )
}

const TAB_ICON = { orders: ShoppingBag, history: History, kitchen: ChefHat, menu: UtensilsCrossed, stock: Package, reports: BarChart3, tables: Table2 }
function TabIcon({ id }) { const Icon = TAB_ICON[id]; return Icon ? <Icon size={15} aria-hidden="true" /> : null }

export default function RestaurantModule() {
  const isMobile = useIsMobile()
  const pad = { padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }
  const [overview, setOverview] = useState(null)
  const [properties, setProperties] = useState([])
  const [propertyId, setPropertyId] = useState('')
  const [tab, setTab] = useState('')
  const [setup, setSetup] = useState(false)
  const [setupTab, setSetupTab] = useState('points')
  const [err, setErr] = useState('')
  const counts = usePending(propertyId, ['guest_orders', 'table_calls', 'kitchen', 'bar'])
  useEffect(() => { Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p); setPropertyId(p[0]?.id || '') }).catch((e) => setErr(hospError(e))) }, [])
  if (!overview) return <div style={{ ...pad, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>
  const has = (k) => useAuthStore.getState().hasPermission(k)
  const canManage = !!overview.can_manage
  const canStock = canManage || has('storekeeper')
  const canOrder = canManage || has('front_desk') || has('pos_cashier')
  const canKitchen = canOrder || has('kitchen')
  // UI-REDESIGN-3: for owners and managers the menu, sections and tables are one-off setup, so they sit behind a Setup button.
  // Everyone else keeps seeing them as tabs, exactly as before.
  const setupGroups = [['Menu and seating', [['points', 'Sales points', MapPin], ['menu', 'Menu', UtensilsCrossed], ['tables', 'Tables', Table2]]]]
  const tabs = [...(canOrder ? [['orders', 'Orders'], ['history', 'All orders']] : []), ...(canKitchen ? [['kitchen', 'Kitchen & bar']] : []),
    ...(canManage ? [] : [['menu', 'Menu']]), ['stock', 'Stock'], ...(canStock ? [['reports', 'Stock reports']] : []), ...(canManage ? [] : [['tables', 'Tables']])]
  const active = tab || tabs[0][0]
  const badge = { orders: (counts.guest_orders || 0) + (counts.table_calls || 0), kitchen: (counts.kitchen || 0) + (counts.bar || 0) }
  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>Restaurant &amp; Bar</h1>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {properties.length > 1 && (
            <select aria-label="Property" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} style={{ minHeight: 42, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 12px', fontSize: 14 }}>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
          {canManage && !setup && <button type="button" style={btnG} onClick={() => { setSetup(true); setErr('') }}><Settings size={16} aria-hidden="true" />Setup</button>}
        </div>
      </div>
      {setup && canManage ? (
        <>
          {err && <div style={errBox} role="alert">{err}</div>}
          <SetupShell backLabel="Restaurant & Bar" groups={setupGroups} active={setupTab} onPick={(id) => { setSetupTab(id); setErr('') }} onBack={() => setSetup(false)}>
            {setupTab === 'menu' && <MenuTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
            {setupTab === 'points' && <SalesPoints key={property.id} property={property} setErr={setErr} onPrices={() => setSetupTab('menu')} />}
            {setupTab === 'tables' && <TablesTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
          </SetupShell>
        </>
      ) : (
      <>
      <div role="tablist" style={{ display: 'flex', gap: 6, marginBottom: 16, overflowX: 'auto' }}>
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={active === id} onClick={() => { setTab(id); setErr('') }} style={{ ...pill(active === id), display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 40, flex: 'none' }}><TabIcon id={id} />{label}<Badge n={badge[id]} /></button>))}
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {canOrder && <div style={{ marginBottom: 16 }}><GuestCalls key={property.id} property={property} scope="restaurant" setErr={setErr} signal={counts.table_calls} /></div>}
      {active === 'orders' && <OrdersTab key={property.id} property={property} setErr={setErr} counts={counts} />}
      {active === 'history' && <OrderHistory key={property.id} property={property} setErr={setErr} />}
      {active === 'kitchen' && <KitchenTab key={property.id} property={property} setErr={setErr} counts={counts} />}
      {active === 'menu' && <MenuTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
      {active === 'stock' && <StockTab key={property.id} property={property} canStock={canStock} setErr={setErr} />}
      {active === 'reports' && canStock && <StockReports key={property.id} property={property} setErr={setErr} />}
      {active === 'tables' && <TablesTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
      </>
      )}
    </div>
  )
}
