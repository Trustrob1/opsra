/**
 * frontend/src/modules/hospitality/RestaurantModule.jsx
 * HOSP-6a — Restaurant & Bar set-up: the menu with recipes (and portions left), the kitchen / bar / housekeeping stock
 * (ingredients, drinks, supplies with units and cost each) and tables.
 * HOSP-6b adds Orders (take an order, send it, pay or charge to a room) and Kitchen (tickets). Managers, front desk and cashiers take
 * orders; kitchen staff see tickets. Managers change the menu and tables; managers and the storekeeper add stock.
 */
import { useCallback, useEffect, useState } from 'react'
import { Settings, UtensilsCrossed, MapPin, Table2, ShoppingBag, History, ChefHat, Package, BarChart3 } from 'lucide-react'
import StockTab from './StockTab'
import { UNIT_CHOICES, num } from './stockUnits'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { card, lab, inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { OrdersTab, KitchenTab } from './OrdersModule'
import TakeOrders from './TakeOrders'
import TableCodes from './TableCodes'
import GuestCalls from './GuestCalls'
import OrderHistory from './OrderHistory'
import usePending from './usePending'
import SetupShell from './SetupShell'
import SalesPoints from './SalesPoints'
import { StockReports } from './StockReports'
import {
  getOverview, getProperties, uploadMenuPhoto, removeMenuPhoto, getStockItems, getMenu, createMenuItem, updateMenuItem,
  getTables, createTable, updateTable, getSections, setSectionPrices, hospError, hospErrorField, toKobo, toNaira,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const OUTLET_LABEL = { restaurant: 'Restaurant', bar: 'Bar', room_service: 'Room service' }
const STATUS_STYLE = { ok: ['#2F9E5B', '#CDEFD8'], low: ['#C47A00', '#FFF3CC'], out: ['#9B2C2C', '#FADADA'], untracked: [ds.gray, '#EEF0F3'] }

function Chip({ status, children }) {
  const [fg, bg] = STATUS_STYLE[status] || STATUS_STYLE.untracked
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 12.5, padding: '3px 10px', borderRadius: 999 }}>{children}</span>
}

function Row({ children }) { return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>{children}</div> }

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

const TAB_ICON = { take: ShoppingBag, orders: ShoppingBag, history: History, kitchen: ChefHat, menu: UtensilsCrossed, stock: Package, reports: BarChart3, tables: Table2 }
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
  const canMoney = canManage || has('front_desk') || has('pos_cashier')
  const taker = !canMoney && has('order_taker')                       // waiters and housekeepers: take and carry, no money
  const canKitchen = canMoney || has('kitchen')
  // UI-REDESIGN-3: for owners and managers the menu, sections and tables are one-off setup, so they sit behind a Setup button.
  // Everyone else keeps seeing them as tabs, exactly as before.
  const setupGroups = [['Menu and seating', [['points', 'Sales points', MapPin], ['menu', 'Menu', UtensilsCrossed], ['tables', 'Tables', Table2]]]]
  const takerOnly = taker && !has('kitchen') && !has('storekeeper')
  const tabs = takerOnly ? [['take', 'Take orders']] : [...(canMoney ? [['orders', 'Orders'], ['history', 'All orders']] : []), ...(taker ? [['take', 'Take orders']] : []), ...(canKitchen ? [['kitchen', 'Kitchen & bar']] : []),
    ...(canManage ? [] : [['menu', 'Menu']]), ['stock', 'Stock'], ...(canStock ? [['reports', 'Stock reports']] : []), ...(canManage ? [] : [['tables', 'Tables']])]
  const active = tab || tabs[0][0]
  const badge = { orders: (counts.guest_orders || 0) + (counts.table_calls || 0), kitchen: (counts.kitchen || 0) + (counts.bar || 0) }
  const quiet = { border: 0, background: 'none', cursor: 'pointer', fontFamily: ds.fontDm, display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, whiteSpace: 'nowrap', padding: 0 }
  const setupButton = canManage && !setup && <button type="button" style={{ ...quiet, color: ds.gray, fontSize: 13.5, fontWeight: 700 }} onClick={() => { setSetup(true); setErr('') }}><Settings size={15} aria-hidden="true" />Setup</button>
  return (
    <div style={{ ...pad, paddingTop: isMobile ? 10 : 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', columnGap: 22, flexWrap: 'wrap', marginBottom: 14, borderBottom: setup ? 0 : `1px solid ${ds.border}` }}>
        <h1 style={{ margin: 0, fontSize: 19, color: ds.dark, whiteSpace: 'nowrap', minHeight: 44, display: 'flex', alignItems: 'center', ...(isMobile ? { flex: 1 } : {}) }}>Restaurant &amp; Bar</h1>
        {isMobile && setupButton}
        {!setup && tabs.length > 1 && (
          <div role="tablist" style={{ display: 'flex', gap: 20, overflowX: 'auto', overflowY: 'hidden', maxWidth: '100%', ...(isMobile ? { flex: '1 1 100%' } : {}) }}>
            {tabs.map(([id, label]) => {
              const on = active === id
              return (
                <button key={id} type="button" role="tab" aria-selected={on} onClick={() => { setTab(id); setErr('') }}
                  style={{ ...quiet, flex: 'none', color: on ? ds.dark : ds.gray, fontSize: 14, fontWeight: on ? 800 : 600, borderBottom: `2px solid ${on ? ds.teal : 'transparent'}`, marginBottom: -1 }}>
                  <TabIcon id={id} />{label}{badge[id] > 0 && <span aria-label={`${badge[id]} waiting`} style={{ fontSize: 12, color: '#B42318', fontWeight: 800 }}>{badge[id] > 99 ? '99+' : badge[id]}</span>}</button>)
            })}
          </div>)}
        <span style={{ flex: 1 }} />
        {properties.length > 1 && (
          <select aria-label="Property" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} style={{ minHeight: 36, borderRadius: 9, border: `1px solid ${ds.border}`, padding: '0 10px', fontSize: 13.5, background: '#fff' }}>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
        {!isMobile && setupButton}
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
      {err && <div style={errBox} role="alert">{err}</div>}
      {(canMoney || taker) && <GuestCalls key={`calls-${property.id}`} property={property} scope="restaurant" setErr={setErr} signal={counts.table_calls} style={{ marginBottom: 12 }} />}
      {active === 'orders' && <OrdersTab key={property.id} property={property} setErr={setErr} counts={counts} />}
      {active === 'history' && <OrderHistory key={property.id} property={property} setErr={setErr} />}
      {active === 'take' && <TakeOrders key={property.id} property={property} setErr={setErr} />}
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
