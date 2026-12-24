/**
 * frontend/src/modules/hospitality/StockTab.jsx
 * Restaurant & Bar > Stock. POS-2: one table, 25 to a page, with quiet filters; adding, receiving, moving, editing, archiving
 * and "where it went" open in a window. Kitchen ingredients and bar drinks only (housekeeping supplies live in Housekeeping).
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readScreen, writeScreen } from '../../utils/screenCache'   // SCREEN-SPEED-1
import { Plus, Search, Pencil, Archive, RotateCcw, History, ArrowRightLeft, ArrowDownUp, MapPin, Upload, Gauge, CheckSquare, Download } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { lab, inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { QuietTabs, Drop, Radios } from './toolbarUi'
import { pill } from './tabPill'
import { Dialog } from './BookingScreenParts'
import { Dot, Pager, ListFrame, RowMenu } from './listUi'
import { headRow, bodyRow, clip } from './listStyles'
import { stockShown, costShown, lowShown } from './listLogic'
import { amount, averageAfter } from './kitchenLogic'
import { UNIT_CHOICES, num } from './stockUnits'
import { ExpiryPanel, PackFields } from './StockExtras'
import { TrailPanel } from './StockReports'
import { AskDialog } from './StoreRequests'
import { packBody, packFromItem, emptyPack } from './stockPack'
import StockImport from './StockImport'                       // STOCK-IMPORT-1
import { LevelsDialog, SetLowDialog } from './StockLevels'
import { lowSource } from './stockImportLogic'
import {
  getStockItems, createStockItem, receiveStockItem, updateStockItem, archiveStockItem, restoreStockItem, getStockTemplate, getSalesPoints, moveStock, getStoreStock, hospError,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const KIND_LABEL = { ingredient: 'Ingredient', drink: 'Drink', shop: 'Shop item', consumable: 'Room supply' }
const placeOf = (kind) => (kind === 'drink' || kind === 'shop' ? 'bar' : kind === 'consumable' ? 'housekeeping' : 'kitchen')
// SHOP-2: screens use the stock place's own name where the business has one.
const placeName = (places, kind) => (placeOf(kind) === 'bar' && places?.bar) || placeOf(kind)
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1)
const SORTS = [['name', 'A to Z'], ['low', 'Low stock first'], ['worth', 'Worth most']]
const PAGE = 25
const small = { ...btnG, minHeight: 32, padding: '0 10px', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 5 }
const dots = { border: 0, background: 'none', cursor: 'pointer', width: 34, height: 34, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: ds.gray }
const rows = { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }
const qtyLabel = (i) => (i.on_hand === null ? '—' : i.prepared && i.unit === 'pcs' ? amount(i.on_hand, 'pcs', true) : `${i.on_hand_label || 0}${i.unit === 'pcs' ? ' pcs' : ''}`)
const packLine = (i) => [i.pack_size && i.packs !== null ? `${i.packs} ${i.pack_name}${i.packs === 1 || /s$/i.test(i.pack_name) ? '' : 's'}${i.loose ? ` + ${i.loose}` : ''}` : '', i.next_expiry ? `next expiry ${i.next_expiry}` : ''].filter(Boolean).join(' · ')
const unitsFor = (i) => [...(i.pack_size ? [['pack', `${i.pack_name} of ${i.pack_size}`]] : []), ...UNIT_CHOICES[i.unit]]
const level = (i) => (i.on_hand !== null && i.on_hand <= 0 ? <Dot k="pay" text="Out" /> : i.low ? <Dot k="new" text="Low" /> : null)

function Fail({ text }) { return text ? <div style={errBox} role="alert">{text}</div> : null }

function CategoryField({ idp, value, onChange, names }) {
  return (
    <div style={{ minWidth: 170, flex: 1 }}>
      <label style={lab} htmlFor={`${idp}-cat`}>Category (optional)</label>
      <input id={`${idp}-cat`} list={`${idp}-cats`} style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} maxLength={40} placeholder="e.g. Beer, Grains" value={value} onChange={(e) => onChange(e.target.value)} />
      <datalist id={`${idp}-cats`}>{names.map((n) => <option key={n} value={n} />)}</datalist>
    </div>)
}

function LowField({ idp, unit, value, onChange }) {
  const units = UNIT_CHOICES[unit]
  return (
    <div style={{ marginTop: 8 }}>
      <label style={lab} htmlFor={`${idp}-low`}>Warn me when stock is at or below (optional)</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <input id={`${idp}-low`} inputMode="decimal" style={{ ...inp, ...tap, width: 120 }} value={value.qty} onChange={(e) => onChange({ ...value, qty: num(e.target.value, true) })} />
        <select aria-label="Unit for the warning" style={{ ...inp, ...tap, width: 120 }} value={units.some(([v]) => v === value.unit) ? value.unit : units[0][0]} onChange={(e) => onChange({ ...value, unit: e.target.value })}>
          {units.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
    </div>)
}

function NewItem({ property, phone, cats, onClose, onDone }) {
  const [f, setF] = useState({ name: '', kind: 'ingredient', unit: 'g', qty: '', qtyUnit: 'kg', cost: '', category: '' })
  const [pk, setPk] = useState(emptyPack('g'))
  const [low, setLow] = useState({ qty: '', unit: 'kg' })
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const cu = UNIT_CHOICES[f.unit]
  const setUnit = (unit) => { setF((x) => ({ ...x, unit, qtyUnit: UNIT_CHOICES[unit][0][0] })); setPk(emptyPack(unit)); setLow((x) => ({ ...x, unit: UNIT_CHOICES[unit][0][0] })) }
  const setKind = (kind) => { setF((x) => ({ ...x, kind, ...(kind !== 'ingredient' ? { unit: 'pcs', qtyUnit: 'pcs' } : {}) })); if (kind !== 'ingredient') { setPk(emptyPack('pcs')); setLow((x) => ({ ...x, unit: 'pcs' })) } }
  const save = async () => {
    setBusy(true); setFail('')
    const name = f.name.trim()
    try {
      const made = await createStockItem(property.id, { name, kind: f.kind, unit: f.unit, ...(f.category.trim() ? { category: f.category.trim() } : {}), ...packBody(pk), ...(Number(f.qty) > 0 ? { quantity: f.qty, quantity_unit: f.qtyUnit } : {}), ...(f.cost ? { unit_cost: f.cost, cost_unit: f.qtyUnit } : {}) })
      let warn = ''
      if (Number(low.qty) > 0 && made?.product_id) await updateStockItem(made.product_id, { low_at: low.qty, low_unit: low.unit }).catch((e) => { warn = ` The low stock warning was not saved: ${hospError(e)}` })
      onDone(`${name} added.${warn}`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title="New stock item" onClose={onClose} phone={phone} width={600}>
      <Fail text={fail} />
      <div style={rows}>
        <div style={{ flex: 2, minWidth: 170 }}><label style={lab} htmlFor="si-name">Name</label>
          <input id="si-name" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} maxLength={80} placeholder="e.g. Rice, Star beer" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div style={{ minWidth: 150 }}><label style={lab} htmlFor="si-kind">Type</label>
          <select id="si-kind" style={{ ...inp, ...tap }} value={f.kind} onChange={(e) => setKind(e.target.value)}>
            <option value="ingredient">Ingredient (kitchen)</option><option value="drink">Drink (bar)</option><option value="shop">Shop item (not a drink)</option><option value="consumable">Room supply (housekeeping)</option></select></div>
        <div style={{ minWidth: 150 }}><label style={lab} htmlFor="si-unit">Counted in</label>
          <select id="si-unit" style={{ ...inp, ...tap }} value={f.unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="pcs">Pieces</option><option value="g">Weight (kg / g)</option><option value="ml">Volume (L / ml)</option></select></div>
      </div>
      <div style={{ ...rows, marginTop: 8 }}><CategoryField idp="si" value={f.category} onChange={(v) => setF({ ...f, category: v })} names={cats} /></div>
      <PackFields idp="si" unit={f.unit} value={pk} onChange={setPk} />
      <div style={{ ...rows, marginTop: 8 }}>
        <div style={{ width: 130 }}><label style={lab} htmlFor="si-qty">Starting stock</label>
          <input id="si-qty" inputMode="decimal" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} placeholder="0" value={f.qty} onChange={(e) => setF({ ...f, qty: num(e.target.value, true) })} /></div>
        <div style={{ width: 110 }}><label style={lab} htmlFor="si-qu">Unit</label>
          <select id="si-qu" style={{ ...inp, ...tap }} value={f.qtyUnit} onChange={(e) => setF({ ...f, qtyUnit: e.target.value })}>{cu.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div style={{ width: 190 }}><label style={lab} htmlFor="si-cost">Cost each (₦ per {cu.find(([v]) => v === f.qtyUnit)?.[1] || 'piece'})</label>
          <input id="si-cost" inputMode="decimal" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} placeholder="optional" value={f.cost} onChange={(e) => setF({ ...f, cost: num(e.target.value, true) })} /></div>
      </div>
      <LowField idp="si" unit={f.unit} value={low} onChange={setLow} />
      <div style={{ marginTop: 14 }}><button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim())} disabled={busy || !f.name.trim()} onClick={save}>Add item</button></div>
    </Dialog>)
}

function EditItem({ item, phone, cats, onClose, onDone }) {
  const [ed, setEd] = useState({ name: item.label, kind: item.kind, unit: item.unit, category: item.category || '' })
  const source = lowSource(item)
  const [pk, setPk] = useState(() => packFromItem(item, item.unit))
  const [low, setLow] = useState(() => { const [qty, unit] = lowShown(item.low_at, item.unit); return { qty, unit } })
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const save = async () => {
    setBusy(true); setFail('')
    try {
      await updateStockItem(item.product_id, { name: ed.name.trim(), kind: ed.kind, unit: ed.unit, ...(ed.category.trim() !== (item.category || '') ? { category: ed.category.trim() } : {}), ...packBody(pk),
        low_at: Number(low.qty) > 0 ? low.qty : '', low_unit: UNIT_CHOICES[ed.unit].some(([v]) => v === low.unit) ? low.unit : UNIT_CHOICES[ed.unit][0][0] })
      onDone('Saved.')
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title={`Edit ${item.label}`} onClose={onClose} phone={phone} width={600}>
      <Fail text={fail} />
      <div style={rows}>
        <div style={{ flex: 2, minWidth: 170 }}><label style={lab} htmlFor="en">Name</label>
          <input id="en" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} maxLength={80} value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></div>
        <div style={{ minWidth: 150 }}><label style={lab} htmlFor="ek">Type</label>
          <select id="ek" style={{ ...inp, ...tap }} value={ed.kind} onChange={(e) => setEd({ ...ed, kind: e.target.value })}>
            <option value="ingredient">Ingredient (kitchen)</option><option value="drink">Drink (bar)</option><option value="shop">Shop item (not a drink)</option><option value="consumable">Room supply (housekeeping)</option></select></div>
        <div style={{ minWidth: 150 }}><label style={lab} htmlFor="eu">Counted in</label>
          <select id="eu" style={{ ...inp, ...tap }} value={ed.unit} onChange={(e) => setEd({ ...ed, unit: e.target.value })}>
            <option value="pcs">Pieces</option><option value="g">Weight (kg / g)</option><option value="ml">Volume (L / ml)</option></select></div>
      </div>
      <div style={{ ...rows, marginTop: 8 }}><CategoryField idp="e" value={ed.category} onChange={(v) => setEd({ ...ed, category: v })} names={cats} /></div>
      <PackFields idp="e" unit={ed.unit} value={pk} onChange={setPk} />
      <LowField idp="e" unit={ed.unit} value={low} onChange={setLow} />
      {source.text && <div style={{ color: ds.gray, fontSize: 13, marginTop: 6 }}>{source.text}{source.kind === 'own' && <> Empty the box above to use the group's number.</>}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !ed.name.trim())} disabled={busy || !ed.name.trim()} onClick={save}>Save</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button></div>
      <div style={{ color: ds.gray, fontSize: 13, marginTop: 8 }}>You can always rename. The type and unit can change only until the item has had stock added or is used in a recipe.</div>
    </Dialog>)
}

function Receive({ property, item, point, places, phone, onClose, onDone }) {
  const where = placeName(places, item.kind)
  const [dest, setDest] = useState(point ? 'place' : null)            // 'store' (the main store gets deliveries first) or 'place' (straight to the kitchen or bar); null while asking
  useEffect(() => { if (point) return; getStoreStock(property.id).then((all) => setDest(all.some((x) => x.store_on_hand !== null && x.store_on_hand !== undefined) ? 'store' : 'place')).catch(() => setDest('place')) }, [property.id, point])
  const [a, setA] = useState({ qty: '', unit: item.pack_size ? 'pack' : UNIT_CHOICES[item.unit][0][0], cost: '', expiry: '', ref: '' })
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const unitName = a.unit === 'pack' ? item.pack_name : unitsFor(item).find(([v]) => v === a.unit)?.[1]
  const off = busy || !dest || !Number(a.qty) || (item.track_expiry && !a.expiry)
  const avg = averageAfter(item, a.qty, a.unit, a.cost)       // KITCHEN-1: shown before saving; the database does the same sum
  const per = (c) => `${naira(Math.round(c[0] * 100) / 100)}${c[1] ? ` per ${c[1]}` : ' each'}`
  const save = async () => {
    setBusy(true); setFail('')
    try {
      await receiveStockItem(property.id, { ...(point ? { point_id: point.id } : {}), ...(dest === 'store' ? { to_store: true } : {}), product_id: item.product_id, quantity: a.qty, unit: a.unit, ...(a.cost ? { unit_cost: a.cost, cost_unit: a.unit } : {}), ...(item.track_expiry ? { expiry_date: a.expiry, ...(a.ref.trim() ? { batch_ref: a.ref.trim() } : {}) } : {}) })
      onDone(`Added ${a.qty} ${a.unit === 'pack' ? item.pack_name : a.unit} to ${item.label}${dest === 'store' ? ' in the main store' : ''}.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title={`Add stock: ${item.label}`} subtitle={`${qtyLabel(item)} now${point ? ` at ${point.name}` : ''}`} onClose={onClose} phone={phone}>
      <Fail text={fail} />
      {!point && dest && (
        <div style={{ marginBottom: 12 }}>
          <div style={lab}>Put it in</div>
          <div role="tablist" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[['store', places?.store || 'Main store'], ['place', cap(where)]].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={dest === k} style={pill(dest === k)} onClick={() => setDest(k)}>{l}</button>)}</div>
          {dest === 'store' && <div style={{ color: ds.gray, fontSize: 13, marginTop: 6 }}>{cap(where)} gets it when it asks the store.</div>}
        </div>)}
      <div style={rows}>
        <div style={{ width: 140 }}><label style={lab} htmlFor="ra">How many received</label>
          <input id="ra" inputMode="decimal" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} value={a.qty} onChange={(e) => setA({ ...a, qty: num(e.target.value, true) })} /></div>
        <div style={{ width: 150 }}><label style={lab} htmlFor="ru">Unit</label>
          <select id="ru" style={{ ...inp, ...tap }} value={a.unit} onChange={(e) => setA({ ...a, unit: e.target.value })}>{unitsFor(item).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div style={{ width: 180 }}><label style={lab} htmlFor="rc">Cost each (₦ per {unitName})</label>
          <input id="rc" inputMode="decimal" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} placeholder="optional" value={a.cost} onChange={(e) => setA({ ...a, cost: num(e.target.value, true) })} /></div>
        {item.track_expiry && <div style={{ width: 160 }}><label style={lab} htmlFor="rx">Expiry date</label>
          <input id="rx" type="date" style={{ ...inp, ...tap }} value={a.expiry} onChange={(e) => setA({ ...a, expiry: e.target.value })} /></div>}
        {item.track_expiry && <div style={{ width: 150 }}><label style={lab} htmlFor="rb">Batch no. (optional)</label>
          <input id="rb" style={{ ...inp, ...tap }} maxLength={60} value={a.ref} onChange={(e) => setA({ ...a, ref: e.target.value })} /></div>}
      </div>
      {avg && (
        <div role="status" style={{ background: '#F5F8FE', border: '1px solid #D6E2FA', borderRadius: 12, padding: '10px 14px', marginTop: 12, fontSize: 14, color: ds.dark }}>
          Average cost becomes <b>{per(avg.after)}</b> (was {per(avg.before)}).
          <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 2 }}>{amount(avg.held, item.unit, item.prepared)} you already have at {per(avg.before)}, and {amount(Math.round(avg.added), item.unit, item.prepared)} new at {per(avg.each)}.</div>
        </div>)}
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, off)} disabled={off} onClick={save}>Add stock</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button></div>
    </Dialog>)
}

function Move({ property, item, point, places, back, phone, onClose, onDone }) {
  const [mv, setMv] = useState({ qty: '', unit: unitsFor(item)[0][0] })
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const main = places?.store || `main ${placeOf(item.kind)}`
  const save = async () => {
    setBusy(true); setFail('')
    try {
      await moveStock(property.id, { point_id: point.id, product_id: item.product_id, quantity: mv.qty, unit: mv.unit, back })
      onDone(`Moved ${mv.qty} ${mv.unit === 'pack' ? item.pack_name : mv.unit} of ${item.label} ${back ? `back from ${point.name}` : `to ${point.name}`}.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title={back ? `Send back to the ${main}` : `Move from the ${main}`} subtitle={`${item.label} · ${qtyLabel(item)} at ${point.name}`} onClose={onClose} phone={phone}>
      <Fail text={fail} />
      <div style={rows}>
        <div style={{ width: 160 }}><label style={lab} htmlFor="mq">{back ? 'How many to send back' : 'How many to move here'}</label>
          <input id="mq" inputMode="decimal" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} value={mv.qty} onChange={(e) => setMv({ ...mv, qty: num(e.target.value, true) })} /></div>
        <div style={{ width: 150 }}><label style={lab} htmlFor="mu">Unit</label>
          <select id="mu" style={{ ...inp, ...tap }} value={mv.unit} onChange={(e) => setMv({ ...mv, unit: e.target.value })}>{unitsFor(item).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !Number(mv.qty))} disabled={busy || !Number(mv.qty)} onClick={save}>Move</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button></div>
    </Dialog>)
}

function ArchiveItem({ item, phone, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const go = async () => {
    setBusy(true); setFail('')
    try { await archiveStockItem(item.product_id); onDone(`${item.label} was archived.`) } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title={`Archive ${item.label}?`} onClose={onClose} phone={phone}>
      <Fail text={fail} />
      <p style={{ color: ds.dark, fontSize: 14, marginTop: 0 }}>It leaves your lists and can't be used in recipes. Its stock history stays, and you can restore it later.</p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={go}>Archive</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Keep</button></div>
    </Dialog>)
}

export default function StockTab({ property, canStock, canAsk = false, setErr }) {
  const phone = useIsMobile()
  const [items, setItems] = useState(() => readScreen(`rb-stock:${property.id}`))
  const [chip, setChip] = useState('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('name')
  const [view, setView] = useState('active')            // active | archived
  const [at, setAt] = useState('')                      // '' = main kitchen, bar and store; else a sales point with its own
  const [ownPoints, setOwnPoints] = useState([])
  const [places, setPlaces] = useState(null)
  const [page, setPage] = useState(1)
  const [hot, setHot] = useState('')                    // the row under the pointer, or last tapped
  const [win, setWin] = useState(null)                  // { type, item?, back? }
  const [msg, setMsg] = useState('')
  const [bump, setBump] = useState(0)
  const [selecting, setSelecting] = useState(false)  // STOCK-IMPORT-1: tick several items, then set one low-stock level for them
  const [picked, setPicked] = useState({})              // product id -> true
  const [cat, setCat] = useState('')                    // SHOP-1: show one category only ('' = all)
  const [atStore, setAtStore] = useState({})            // product id -> { label, none }: what the main store holds (storekeeper and managers)
  useEffect(() => { getSalesPoints(property.id).then((d) => { setPlaces(d?.places || null); setOwnPoints((d?.points || []).filter((p) => p.drinks_source === 'own' || p.food_source === 'own')) }).catch(() => setOwnPoints([])) }, [property.id])
  const load = useCallback(() => {
    getStockItems(property.id, undefined, view === 'archived', at || null).then((x) => { setItems(x); if (view === 'active' && !at) writeScreen(`rb-stock:${property.id}`, x) }).catch((e) => setErr(hospError(e)))
    if (canStock && !at) getStoreStock(property.id).then((all) => setAtStore(Object.fromEntries(all.filter((x) => x.store_label).map((x) => [x.product_id, { label: x.store_label, none: !x.store_on_hand }])))).catch(() => setAtStore({}))
  }, [property.id, setErr, view, at, canStock])
  useEffect(() => { load() }, [load])
  const refresh = () => { setBump((n) => n + 1); load() }
  const refresh_ = refresh
  const getTemplate = () => getStockTemplate(property.id, 'xlsx').then((b) => {        // STOCK-IMPORT-4: the blank spreadsheet, without opening the upload window
    const url = URL.createObjectURL(b)
    const a = document.createElement('a')
    a.href = url; a.download = 'opsra-stock-template.xlsx'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }).catch((e) => setErr(hospError(e)))
  const done = (text) => { setWin(null); setErr(''); setMsg(text); refresh() }
  const change = (fn) => (v) => { fn(v); setPage(1); setMsg('') }
  const goTo = change((id) => { setItems(null); setAt(id); setView('active') })
  const point = ownPoints.find((p) => p.id === at)
  const all = (items || []).filter((i) => i.kind !== 'consumable')
  const supplies = (items || []).filter((i) => i.kind === 'consumable')
  const catNames = [...new Set((items || []).map((i) => i.category).filter(Boolean))].sort()
  const inCat = catNames.includes(cat) ? cat : ''
  const shown = stockShown((items || []).filter((i) => !inCat || i.category === inCat), chip, q, sort)
  const chosen = (items || []).filter((i) => picked[i.product_id])
  const last = Math.max(1, Math.ceil(shown.length / PAGE))
  const now = Math.min(page, last)
  const part = shown.slice((now - 1) * PAGE, now * PAGE)
  const costs = all.some((i) => 'value' in i)
  const worth = shown.reduce((n, i) => n + (i.value || 0), 0)
  const missing = [...new Set(all.filter((i) => !i.place_set).map((i) => i.place))]
  const grid = `${selecting ? '34px ' : ''}minmax(160px,1fr) 90px minmax(100px,150px) minmax(150px,200px) ${costs ? '110px 110px ' : ''}170px`
  const sub = (i) => [packLine(i), atStore[i.product_id] ? (atStore[i.product_id].none ? 'None in the main store' : `Main store has ${atStore[i.product_id].label}`) : ''].filter(Boolean).join(' · ')   // COMPARE-LOC-1
  const menuFor = (i) => {
    if (!canStock) return []
    if (view === 'archived') return [{ key: 'restore', label: 'Restore', icon: <RotateCcw size={15} />, run: () => restoreStockItem(i.product_id).then(() => done(`${i.label} is back in use.`)).catch((e) => setErr(hospError(e))) }]
    if (at) return [{ key: 'to', label: `Move from ${places?.store || `main ${placeOf(i.kind)}`}`, icon: <ArrowRightLeft size={15} />, run: () => setWin({ type: 'move', item: i, back: false }) },
      { key: 'back', label: 'Send back', icon: <ArrowRightLeft size={15} />, run: () => setWin({ type: 'move', item: i, back: true }) }]
    return [...(i.place_set ? [{ key: 'trail', label: 'Where it went', icon: <History size={15} />, run: () => setWin({ type: 'trail', item: i }) }] : []),
      { key: 'edit', label: 'Edit', icon: <Pencil size={15} />, run: () => setWin({ type: 'edit', item: i }) },
      { key: 'archive', label: 'Archive', icon: <Archive size={15} />, run: () => setWin({ type: 'archive', item: i }) }]
  }
  const canAdd = (i) => canStock && view === 'active' && i.place_set && !i.prepared   // prepared food is added on the Prep tab
  const askButton = (i) => <button type="button" style={small} onClick={(e) => { e.stopPropagation(); setWin({ type: 'ask', item: i }) }}>Ask</button>
  const addButton = (i) => <button type="button" style={small} onClick={(e) => { e.stopPropagation(); setWin({ type: 'add', item: i }) }}><Plus size={14} aria-hidden="true" />Add stock</button>
  const chips = [['all', 'All', all.length], ['drink', 'Drinks'], ['shop', 'Shop items'], ['ingredient', 'Ingredients'], ['low', 'Low or out', all.filter((i) => i.low).length], ['consumable', 'Room supplies', supplies.length]]
  const tick = (id) => setPicked((x) => { const n = { ...x }; if (n[id]) delete n[id]; else n[id] = true; return n })
  const stopSelecting = () => { setSelecting(false); setPicked({}) }
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: phone ? '1 1 100%' : 'none', maxWidth: '100%' }}><QuietTabs label="Show" items={chips} value={chip} onChange={change(setChip)} phone={phone} /></div>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 0 }}>
          <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input aria-label="Find a stock item" placeholder="Find a stock item" value={q} maxLength={60} onChange={(e) => change(setQ)(e.target.value)} style={{ ...inp, width: '100%', minHeight: 38, boxSizing: 'border-box', paddingLeft: 36 }} />
        </div>
        {ownPoints.length > 0 && (
          <Drop label={point?.name || 'Main stock'} icon={<MapPin size={14} aria-hidden="true" />} active={!!at}>
            {(close) => <Radios name="Where the stock is kept" value={at} items={[['', 'Main stock'], ...ownPoints.map((p) => [p.id, p.name])]} onChange={(v) => { goTo(v); close() }} />}
          </Drop>)}
        {catNames.length > 0 && (
          <Drop label={inCat || 'All categories'} active={!!inCat} width={220}>
            {(close) => <Radios name="Category" value={inCat} items={[['', 'All categories'], ...catNames.map((c) => [c, c])]} onChange={(v) => { change(setCat)(v); close() }} />}
          </Drop>)}
        <Drop label={SORTS.find(([k]) => k === sort)[1]} icon={<ArrowDownUp size={14} aria-hidden="true" />} width={220}>
          {(close) => <Radios name="Sort" value={sort} items={costs ? SORTS : SORTS.slice(0, 2)} onChange={(v) => { change(setSort)(v); close() }} />}
        </Drop>
        {!at && (
          <Drop label={view === 'active' ? 'In use' : 'Archived'} active={view === 'archived'} width={180}>
            {(close) => <Radios name="Which items" value={view} items={[['active', 'In use'], ['archived', 'Archived']]} onChange={(v) => { if (v !== view) { setItems(null); change(setView)(v) } close() }} />}
          </Drop>)}
        {canAsk && !at && <button type="button" style={{ ...btnP, minHeight: 36, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setWin({ type: 'ask' })}>Ask the store</button>}
        {canStock && !at && view === 'active' && <button type="button" style={{ ...small, minHeight: 36 }} aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}><CheckSquare size={15} aria-hidden="true" />{selecting ? 'Done choosing' : 'Choose items'}</button>}
        {canStock && !at && <button type="button" style={{ ...small, minHeight: 36 }} onClick={() => setWin({ type: 'levels' })}><Gauge size={15} aria-hidden="true" />Low-stock levels</button>}
        {canStock && !at && <button type="button" style={{ ...small, minHeight: 36 }} onClick={getTemplate}><Download size={15} aria-hidden="true" />Download template</button>}
        {canStock && !at && <button type="button" style={{ ...small, minHeight: 36 }} onClick={() => setWin({ type: 'import' })}><Upload size={15} aria-hidden="true" />Upload a spreadsheet</button>}
        {canStock && !at && <button type="button" style={{ ...btnP, minHeight: 36, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setWin({ type: 'new' })}><Plus size={16} aria-hidden="true" />New item</button>}
      </div>
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      {selecting && (
        <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: ds.mint, border: `1.5px solid ${ds.teal}`, borderRadius: 12, padding: '8px 12px' }}>
          <b style={{ color: ds.dark, fontSize: 14 }}>{chosen.length} chosen</b>
          <span style={{ color: ds.gray, fontSize: 13 }}>Tick the items, then set one low-stock level for them.</span><span style={{ flex: 1 }} />
          <button type="button" style={disabled({ ...small, minHeight: 36 }, !chosen.length)} disabled={!chosen.length} onClick={() => setWin({ type: 'setlow' })}>Set low-stock level</button>
        </div>)}
      {point && <div style={{ color: ds.gray, fontSize: 13.5 }}>What {point.name} keeps itself. Move stock here from the {places?.store || 'main stock'}, or add a delivery straight to it.</div>}
      {missing.length > 0 && <div style={{ color: '#9A4B00', fontSize: 14 }}>Choose the {missing.join(' and ')} stock place in Home › Setup › Hotel settings to see and add stock there.</div>}
      {view === 'active' && !at && <ExpiryPanel property={property} canStock={canStock} setErr={setErr} refreshKey={bump} onChanged={load} />}
      {!items ? <div style={{ color: ds.gray }}><Loading list /></div> : (
        <ListFrame height={phone ? null : 'max(420px, calc(100dvh - 230px))'}>
          {!phone && <div style={headRow(grid)}>{selecting && <span />}<span>Item</span><span>Type</span><span>Category</span><span>In stock</span>{costs && <><span style={{ textAlign: 'right' }}>Average cost</span><span style={{ textAlign: 'right' }}>Worth</span></>}<span /></div>}
          <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
            {shown.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{(chip === 'consumable' ? supplies.length : all.length) === 0 ? (view === 'archived' ? 'No archived items.' : chip === 'consumable' ? 'No room supplies yet. Add them one by one, or upload a spreadsheet.' : 'Nothing here yet. Add items one by one, or upload a spreadsheet.') : 'Nothing matches that.'}</p>}
            {part.map((i) => {
              const on = hot === i.product_id
              const cost = costShown(i)
              const events = { onMouseEnter: () => setHot(i.product_id), onClick: () => setHot(i.product_id), onFocus: () => setHot(i.product_id) }
              return phone ? (
                <div key={i.product_id} {...events} style={{ padding: '10px 12px', borderBottom: `1px solid ${ds.border}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {selecting && <input type="checkbox" aria-label={`Choose ${i.label}`} checked={!!picked[i.product_id]} onChange={() => tick(i.product_id)} style={{ width: 20, height: 20 }} />}
                    <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, color: ds.dark, fontSize: 14 }}>{i.label}</div><div style={{ color: ds.gray, fontSize: 12.5 }}>{[KIND_LABEL[i.kind], i.category, sub(i)].filter(Boolean).join(' · ')}</div></div>
                    <div style={{ textAlign: 'right' }}><div style={{ fontWeight: 700, color: ds.dark, fontSize: 14 }}>{qtyLabel(i)}</div>{level(i)}</div>
                    <RowMenu label={`More for ${i.label}`} items={menuFor(i)} buttonStyle={dots} />
                  </div>
                  {on && canAdd(i) && <div style={{ marginTop: 8 }}>{addButton(i)}</div>}
                  {canAsk && view === 'active' && !at && !i.prepared && i.kind !== 'consumable' && <div style={{ marginTop: 8 }}>{askButton(i)}</div>}
                </div>
              ) : (
                <div key={i.product_id} {...events} style={{ ...bodyRow(grid, 46), background: picked[i.product_id] ? '#EEF4FF' : on ? '#F6F9FF' : '#fff' }}>
                  {selecting && <input type="checkbox" aria-label={`Choose ${i.label}`} checked={!!picked[i.product_id]} onChange={() => tick(i.product_id)} style={{ width: 18, height: 18 }} />}
                  <span style={{ minWidth: 0 }}><span style={{ ...clip, display: 'block', fontWeight: 700 }}>{i.label}</span>{sub(i) && <span style={{ ...clip, display: 'block', fontSize: 12, color: ds.gray }}>{sub(i)}</span>}</span>
                  <span style={{ color: ds.gray }}>{KIND_LABEL[i.kind]}</span>
                  <span style={{ ...clip, color: ds.gray }}>{i.category || '—'}</span>
                  <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}><strong>{qtyLabel(i)}</strong>{level(i)}</span>
                  {costs && <><span style={{ textAlign: 'right', color: ds.gray }}>{cost ? `${naira(cost[0])}${cost[1] ? ` / ${cost[1]}` : ''}` : '—'}</span>
                    <span style={{ textAlign: 'right' }}>{i.value === null || i.value === undefined ? '—' : naira(i.value)}</span></>}
                  <span style={{ display: 'flex', justifyContent: 'flex-end', gap: 4, alignItems: 'center' }}>
                    {on && canAdd(i) && addButton(i)}
                    {canAsk && view === 'active' && !at && !i.prepared && i.kind !== 'consumable' && askButton(i)}
                    <RowMenu label={`More for ${i.label}`} items={menuFor(i)} buttonStyle={{ ...dots, color: on ? ds.dark : '#C0C6D0' }} />
                  </span>
                </div>)
            })}
          </div>
          <Pager page={now} size={PAGE} total={shown.length} noun={shown.length === 1 ? 'item' : 'items'} onPage={setPage} numbers={!phone}>
            {costs && <span style={{ marginRight: 12 }}>{chip === 'all' && !inCat && !q.trim() ? 'Stock worth' : 'Worth of these'} <strong style={{ color: ds.dark }}>{naira(worth)}</strong></span>}
          </Pager>
        </ListFrame>)}
      {win?.type === 'ask' && <AskDialog property={property} place={(win.item ? placeOf(win.item.kind) === 'bar' : !useAuthStore.getState().hasPermission('kitchen')) ? 'bar' : 'kitchen'} canBoth preset={win.item?.product_id} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'new' && <NewItem property={property} phone={phone} cats={catNames} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'import' && <StockImport property={property} phone={phone} onClose={(refresh) => { setWin(null); if (refresh) refresh_() }} onDone={(text) => { setErr(''); setMsg(text) }} />}
      {win?.type === 'levels' && <LevelsDialog property={property} phone={phone} onClose={() => { setWin(null); refresh() }} onSaved={(text) => { setErr(''); setMsg(text) }} />}
      {win?.type === 'setlow' && <SetLowDialog items={chosen} phone={phone} onClose={() => setWin(null)} onDone={(text) => { stopSelecting(); done(text) }} />}
      {win?.type === 'add' && <Receive property={property} item={win.item} point={point} places={places} phone={phone} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'edit' && <EditItem item={win.item} phone={phone} cats={catNames} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'move' && point && <Move property={property} item={win.item} point={point} places={places} back={win.back} phone={phone} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'archive' && <ArchiveItem item={win.item} phone={phone} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'trail' && <Dialog title={win.item.label} onClose={() => { setWin(null); refresh() }} phone={phone} width={760}><TrailPanel property={property} item={win.item} setErr={setErr} onClose={() => setWin(null)} /></Dialog>}
    </div>
  )
}
