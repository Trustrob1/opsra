/**
 * frontend/src/modules/hotelsignup/SetupPlan.jsx
 * HOTEL-SETUP-PLAN-1 - "Review your hotel setup": the owner checks each section of a saved draft, then creates it all at
 * once. What is missing is decided by the server. Opsra never fills in a price.
 * HOTEL-SETUP-PLAN-3 - branches (each with its rooms, rules, times and bank account), the main store, the branch each
 * person works at, and the plan's room limit.
 * HOTEL-SELL-POINTS-1 - where each branch sells (sales points) and the prices that differ there. Both optional.
 * HOTEL-SETUP-EXCEL-1 - selling prices and place prices by spreadsheet, "Download my list", and "Update my hotel" for a
 * hotel that is created and still waiting for approval.
 * SETUP-REOPEN-1 - after approval the owner gets the same sections filled from the hotel (SetupReopen.jsx, live = true here).
 */
import { useEffect, useRef, useState } from 'react'
import { Banknote, BedDouble, Boxes, Building2, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, ClipboardCheck, Download, MapPin, Pencil, Plus, Store, Tags, Trash2, Upload, Users, UtensilsCrossed, X } from 'lucide-react'
import { Tile, Pill } from './IconTile'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import Loading from '../../components/Loading'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { hospError } from '../../services/hospitality.service'
import { getSetupPlan, saveSetupPlan, createFromSetupPlan, getSetupTemplate, readSetupFile, getSetupChanges, updateFromSetupPlan } from '../../services/hotelSetupPlan.service'
import { toDraft, fromDraft, badMoney, nairaText, mergeRows, toBranchDraft, fromBranchDraft, badPercent, newBranch, branchTitle, MAX_BRANCHES, toPriceMap, fromPriceMap, badPlacePrice, mergePlacePrices, changeText, badRuleNumber } from '../../utils/setupPlan'
import RulesEditor, { rulesRows } from './RulesEditor'
import { PointsEditor, PlacePricesEditor } from './SellPoints'
import SetupReopen from './SetupReopen'
import { getSetupLive } from '../../services/hotelSetupPlan.service'

const OUTLETS = [['restaurant', 'Restaurant'], ['bar', 'Bar'], ['room_service', 'Room service']]
const KINDS = [['', 'Choose…'], ['ingredient', 'Kitchen ingredient'], ['drink', 'Drink'], ['shop', 'Shop item'], ['consumable', 'Room supply']]
const UNITS = [['pcs', 'Pieces'], ['g', 'Weight (kg, g)'], ['ml', 'Liquid (L, ml)']]
const label = (list, id) => (list.find(([k]) => k === id) || [])[1] || ''

// What one line of each list section holds, and which plan key it is saved under.
const LISTS = {
  rooms: { key: 'room_types', add: 'Add a room type', blank: { name: '', count: '', max_guests: '2', start: '', prefix: '', floor: '', price_kobo: '', deposit_kobo: '' },
    fields: [['name', 'Room type'], ['count', 'Number of rooms', 'number'], ['max_guests', 'Guests per room', 'number'], ['floor', 'Floor (optional)'], ['prefix', 'Letters before the number (optional)'], ['start', 'First room number (optional)', 'number']] },
  prices: { key: 'room_types', fields: [['price_kobo', 'Price per night (₦)', 'money'], ['deposit_kobo', 'Caution deposit (₦, optional)', 'money']] },
  menu: { key: 'menu', add: 'Add a menu item', blank: { name: '', category: '', outlet: 'restaurant', price_kobo: '' },
    fields: [['name', 'Item'], ['price_kobo', 'Price (₦)', 'money'], ['outlet', 'Sold in', OUTLETS], ['category', 'Group (optional)']] },
  stock: { key: 'stock', add: 'Add a stock item', blank: { name: '', kind: '', unit: 'pcs', qty: '', sell_price_kobo: '' },
    fields: [['name', 'Item'], ['kind', 'Kind', KINDS], ['unit', 'Counted in', UNITS], ['qty', 'Opening qty (pcs, kg or L)'], ['sell_price_kobo', 'Selling price ₦ (optional)', 'money']] },
  staff: { key: 'staff', add: 'Add a person', blank: { name: '', email: '', job: '' },
    fields: [['name', 'Full name'], ['email', 'Email', 'email'], ['job', 'Job', 'jobs']] },
}

const NOTES = {
  prices: 'Opsra never fills in a price for you. Check each figure.',
  stock: 'List what you keep. Opening qty is optional: it goes into stock only after Opsra approves your hotel and you confirm it.',
  staff: 'Each person gets an email and sets their own password.',
  points: 'Optional. It sets up Sales points for you, so each sale comes off the right place.',
  place_prices: 'Optional. Only fill in what differs from the normal price.',
  hotel: 'Rooms, prices, deposits and rules are set for each branch. Menu and stock items are shared by all branches. The bank account can be added later.',
}
export const ICONS = { hotel: Building2, rooms: BedDouble, prices: Banknote, rules: ClipboardCheck, points: Store, menu: UtensilsCrossed, place_prices: Tags, stock: Boxes, staff: Users }   // HOTEL-ICONS-1
const LIVE_NOTES = {
  hotel: 'Branches are added or removed in the hotel settings.',
  prices: 'A new price is for new bookings. Bookings already made keep their price.',
  stock: 'Stock counts are not changed here. Use Count stock for that. Selling prices are under Menu.',
  staff: 'A new person gets an email and sets their own password. To change or remove someone, use Admin, Users.',
  points: 'Untick a place to stop selling there.',
  place_prices: NOTES.place_prices,
}
export const noteFor = (key, live) => (live ? LIVE_NOTES[key] : NOTES[key])
const PER_BRANCH = ['rooms', 'prices', 'rules', 'points', 'place_prices']
const STORES = [['own', 'Each branch has its own main store', 'Deliveries go to that branch’s store.'], ['shared', 'One shared main store supplies every branch', 'Branches request stock from it.']]
const time = (t) => {
  const [h, m] = String(t || '').split(':').map(Number)
  if (Number.isNaN(h)) return '—'
  return h === 12 && !m ? '12:00 noon' : `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}
const fieldsFor = (sectionKey, plan) => (sectionKey === 'staff' && plan.branches.length > 1
  ? [...LISTS.staff.fields, ['branch', 'Works at', [['', 'All branches'], ...plan.branches.map((b, i) => [b.id, branchTitle(plan, i)])]]]
  : LISTS[sectionKey].fields)

function BranchTabs({ plan, value, onChange, problems = [] }) {
  if (plan.branches.length < 2) return null
  return (
    <div role="group" aria-label="Branch" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
      {plan.branches.map((b, i) => {
        const on = b.id === value
        return (
          <button key={b.id} type="button" aria-pressed={on} onClick={() => onChange(b.id)}
            style={{ display: 'inline-flex', gap: 8, alignItems: 'center', minHeight: 44, padding: '0 16px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, fontWeight: 700, border: `1px solid ${on ? ds.teal : ds.border}`, background: on ? ds.teal : '#fff', color: on ? '#fff' : ds.tealDark }}>
            <MapPin size={17} aria-hidden="true" />{branchTitle(plan, i)}{problems.some((p) => p.branch === b.id) && <CircleAlert size={15} role="img" aria-label="needs something" style={{ color: on ? '#fff' : '#8A5300' }} />}
          </button>)
      })}
    </div>
  )
}

function Tag({ section }) {
  if (section.status === 'missing') return <Pill tone="warn">{section.missing} missing</Pill>
  return section.status === 'ready' ? <Pill tone="ok">Ready</Pill> : <Pill tone="none">Nothing yet</Pill>
}

// HOTEL-ICONS-1: what an empty section shows, with the next thing to do
function Empty({ icon: Icon, text, action, onAction, plus = true }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '24px 12px', textAlign: 'center' }}>
      <Icon size={36} aria-hidden="true" style={{ color: '#8A93A3' }} />
      <div style={{ color: ds.gray }}>{text}</div>
      {action && <button type="button" style={{ ...btnP, minHeight: 44, justifyContent: 'center' }} onClick={onAction}>{plus && <Plus size={16} aria-hidden="true" />}{action}</button>}
    </div>)
}

const emptyProps = (key, onAdd, onRooms) => {
  if (key === 'points') return { icon: Store, text: 'Say where guests pay: front desk, lounge, bar. This section is optional.', action: 'Choose your places', onAction: onAdd, plus: false }
  if (key === 'place_prices') return { icon: Tags, text: 'Same price everywhere. Fill this in only if a place charges differently.', action: 'Set a different price', onAction: onAdd, plus: false }
  if (key === 'prices') return { icon: Banknote, text: 'Add your room types under Rooms first.', action: 'Go to Rooms', onAction: onRooms, plus: false }
  const text = key === 'rooms' ? 'No room types yet for this branch.' : 'Nothing added yet. This section is optional.'
  return { icon: ICONS[key], text, action: LISTS[key]?.add, onAction: onAdd }
}

// ───────────── reading a section ─────────────

function table(key, plan, branch, live) {
  const types = branch.room_types
  const many = plan.branches.length > 1
  if (key === 'hotel') {
    const rows = live ? [] : [['Name', plan.hotel.name || null], ['Kind', plan.hotel.kind === 'shortlet' ? 'Shortlet' : 'Hotel']]
    const flagged = new Set()
    plan.branches.forEach((b, i) => {
      const from = rows.length
      if (many) rows.push(['Branch', branchTitle(plan, i)])
      rows.push(['Address', [b.address, b.city].filter(Boolean).join(', ') || '—'], ['Phone', b.phone || '—'],
        ['Check-in / check-out', `${time(b.check_in_time)} / ${time(b.check_out_time)}`],
        ['Bank account', b.bank_name || b.account_number ? [b.bank_name, b.account_number, b.account_name].filter(Boolean).join(' · ') : 'Can be added later'])
      if (!live) rows.push(['Stock places', [plan.main_store === 'shared' && many ? 'Shared main store' : 'Main store', 'Linen room', b.kitchen && 'Kitchen', b.points?.length ? b.stock_point : b.bar && 'Bar', ...(b.points || []).filter((p) => p.stock === 'own').map((p) => `${p.name} stock`), b.minibars && 'Mini-bars'].filter(Boolean).join(', ')])
      flagged.add(from)
    })
    return { cols: ['', ''], rows, missing: ['Add a name'], flagged: null }
  }
  if (key === 'rooms') return { cols: ['Room type', 'Rooms', 'Guests', 'Floor'], rows: types.map((t) => [t.name || null, t.count || null, t.max_guests || 2, t.floor || '—']), missing: ['Add a name', 'How many?'] }
  if (key === 'prices') return { cols: ['Room type', 'Price per night', 'Caution deposit'], rows: types.map((t) => [`${t.name || 'Room type'} · ${t.count || 0} rooms`, t.price_kobo ? `₦${nairaText(t.price_kobo)}` : null, t.deposit_kobo ? `₦${nairaText(t.deposit_kobo)}` : 'None']), missing: ['', 'Add a price'] }
  if (key === 'rules') {
    const rows = rulesRows(branch, !!(branch.kitchen || branch.bar))
    if (many && !live) rows.push(['Main store, for all branches', STORES.find(([k]) => k === plan.main_store)[1]])
    return { cols: ['', ''], rows, missing: ['', 'Enter a number, or 0 for none'] }
  }
  if (key === 'points') {
    const points = branch.points || []
    return { cols: ['Place', 'Drinks come from', 'Who sells'], missing: ['', '', 'Choose who'], rows: points.map((p) => [p.name,
      p.stock === 'own' ? 'Its own stock' : branch.stock_point,
      p.staff_mode !== 'chosen' ? 'All staff' : plan.staff.filter((s) => (p.staff || []).includes(s.email)).map((s) => s.name).join(', ') || null]) }
  }
  if (key === 'place_prices') return { cols: ['Item', 'Place', 'Price there'], missing: [], rows: (plan.place_prices || []).filter((r) => r.branch === branch.id)
    .map((r) => [r.item, r.point, r.not_sold ? 'Not sold there' : `₦${nairaText(r.price_kobo)}`]) }
  if (key === 'menu') return { cols: ['Item', 'Price', 'Sold in'], rows: plan.menu.map((m) => [m.name || null, m.price_kobo ? `₦${nairaText(m.price_kobo)}` : null, label(OUTLETS, m.outlet)]), missing: ['Add a name', 'Add a price'] }
  if (key === 'stock' && live) return { cols: ['Item', 'Kind', 'Counted in'], rows: plan.stock.map((s) => [s.name || null, s.kind ? label(KINDS, s.kind) : null, label(UNITS, s.unit)]), missing: ['Add a name', 'Choose a kind'] }
  if (key === 'staff' && live) return { cols: ['Name', 'Email', 'Job'], rows: plan.staff.map((p) => [p.name || null, p.email || null, p.job || null]), missing: ['Add a name', 'Add an email', 'Choose a job'] }
  if (key === 'stock') return { cols: ['Item', 'Kind', 'Counted in', 'Opening qty', 'Selling price'], rows: plan.stock.map((s) => [s.name || null, s.kind ? label(KINDS, s.kind) : null, label(UNITS, s.unit), s.qty ? `${s.qty} ${s.qty_unit}` : '—',
    s.sell_price_kobo ? `₦${nairaText(s.sell_price_kobo)}` : ['drink', 'shop'].includes(s.kind) ? 'None yet' : 'Not sold']), missing: ['Add a name', 'Choose a kind'] }
  const at = (id) => { const i = plan.branches.findIndex((b) => b.id === id); return i < 0 ? 'All branches' : branchTitle(plan, i) }
  return { cols: ['Name', 'Email', 'Job', ...(many ? ['Works at'] : [])], rows: plan.staff.map((p) => [p.name || null, p.email || null, p.job || null, ...(many ? [at(p.branch)] : [])]), missing: ['Add a name', 'Add an email', 'Choose a job'] }
}

export function Reading({ section, plan, phone, tab, onTab, onAdd, onRooms, live }) {
  const perBranch = PER_BRANCH.includes(section.key)
  const branch = plan.branches.find((b) => b.id === tab) || plan.branches[0]
  const t = table(section.key, plan, branch, live)
  const tabs = perBranch && plan.branches.length > 1 && <div style={{ padding: '14px 20px 0' }}><BranchTabs plan={plan} value={branch.id} onChange={onTab} problems={section.problems} /></div>
  if (!t.rows.length) return <div>{tabs}<Empty {...emptyProps(section.key, onAdd, onRooms)} /></div>
  const mine = perBranch ? section.problems.filter((p) => p.branch === branch.id) : section.problems
  const flagged = new Set(['hotel', 'rules'].includes(section.key) ? [] : mine.map((p) => p.index))
  const pairs = section.key === 'hotel' || section.key === 'rules'
  const cols = pairs ? (phone ? '1fr' : '1fr 2fr') : `1.4fr repeat(${t.cols.length - 1}, 1fr)`
  return (
    <div>
      {tabs}
      {!phone && !pairs && (
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 12, padding: '12px 20px', borderBottom: `1px solid ${ds.border}`, fontSize: 13, color: ds.gray, fontWeight: 700 }}>
          {t.cols.map((c) => <span key={c}>{c}</span>)}
        </div>)}
      {t.rows.map((r, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: phone && !pairs ? '1fr' : cols, gap: phone ? 4 : 12, padding: '12px 20px', borderBottom: `1px solid ${ds.border}`, fontSize: 15, color: ds.dark, background: flagged.has(i) ? '#FFF9EC' : 'transparent', overflowWrap: 'anywhere' }}>
          {r.map((cell, c) => (
            <span key={c} style={{ fontWeight: c === 0 ? 700 : 400, minWidth: 0 }}>
              {phone && c > 0 && !pairs && <span style={{ color: ds.gray, fontSize: 13 }}>{t.cols[c]}: </span>}
              {cell ?? <b style={{ color: '#8A5300' }}>{t.missing[c] || t.missing[0]}</b>}
            </span>))}
        </div>))}
    </div>
  )
}

// ───────────── editing a section ─────────────

function Check({ checked, onChange, title, sub, radio }) {
  return (
    <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', border: `1px solid ${ds.border}`, borderRadius: 12, padding: '12px 14px', marginBottom: 10, cursor: 'pointer', background: radio && checked ? ds.mint : '#fff' }}>
      <input type={radio ? 'radio' : 'checkbox'} name={radio || undefined} checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2, flex: '0 0 auto' }} />
      <span><b style={{ fontSize: 15, color: ds.dark }}>{title}</b><span style={{ display: 'block', fontSize: 14, color: ds.gray, marginTop: 2 }}>{sub}</span></span>
    </label>
  )
}

function Field({ id, title, type, value, onChange, jobs, warn, bare, placeholder }) {
  const style = { ...inp, minHeight: 46, width: '100%', boxSizing: 'border-box', fontSize: 16, ...(warn ? { border: '2px solid #8A5300' } : {}) }
  const options = type === 'jobs' ? [['', 'Choose…'], ...jobs.map((j) => [j, j])] : Array.isArray(type) ? type : null
  return (
    <div style={{ minWidth: 0 }}>
      {!bare && <label style={lab} htmlFor={id}>{title}</label>}
      {options
        ? <select id={id} aria-label={bare ? title : undefined} style={style} value={value || ''} onChange={(e) => onChange(e.target.value)}>{options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        : <input id={id} aria-label={bare ? title : undefined} style={style} type={type === 'email' || type === 'time' ? type : 'text'} inputMode={type === 'number' ? 'numeric' : type === 'money' ? 'decimal' : undefined}
            placeholder={placeholder || (type === 'money' ? (title.includes('optional') ? 'None' : 'Add a price') : undefined)} value={value || ''} onChange={(e) => onChange(e.target.value)} />}
    </div>
  )
}

// ───────────── many items from a spreadsheet (menu and stock) ─────────────

const SHEETS = { menu: 'Columns: Item, Price, Sold in, Group, and one for each place you sell at. Excel or CSV, up to 300 items.', stock: 'Columns: Item, Kind, Counted in, Opening qty, Selling price, and one for each place you sell at. Up to 300 items.' }

function UploadBar({ section, busy, onFile, onError, listed }) {
  const input = useRef(null)
  const download = (mine) => getSetupTemplate(section, 'xlsx', mine).then((blob) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = mine ? `opsra-my-${section}-list.xlsx` : `opsra-${section}-template.xlsx`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }).catch(() => onError('The file could not be downloaded. Please try again.'))
  return (
    <div style={{ border: `1px solid ${ds.teal}`, background: ds.mint, borderRadius: 12, padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
      <div style={{ flex: '1 1 240px' }}>
        <b style={{ color: ds.dark }}>Many items? Use Excel.</b>
        <div style={{ fontSize: 14, color: '#475569', marginTop: 2 }}>{SHEETS[section]}</div>
        {listed > 0 && <div style={{ fontSize: 14, color: '#475569', marginTop: 4 }}>“My list” already has what you listed. Fill in what is missing and upload it again. Nothing is removed.</div>}
      </div>
      {listed > 0 && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => download(true)}><Download size={15} aria-hidden="true" />Download my list</button>}
      <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => download(false)}><Download size={15} aria-hidden="true" />Download Excel template</button>
      <input ref={input} type="file" accept=".xlsx,.csv" aria-label="Choose a spreadsheet" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
      <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44 }} disabled={busy} onClick={() => input.current?.click()}><Upload size={15} aria-hidden="true" />{busy ? 'Reading…' : 'Upload file'}</button>
    </div>
  )
}

export function Editor({ sectionKey, plan, jobs, phone, busy, firstFile, addFirst, tab, onTab, onSave, onCancel, onRooms, onGo, live, locked }) {
  const list = LISTS[sectionKey]
  const roomly = sectionKey === 'rooms' || sectionKey === 'prices'
  const selling = sectionKey === 'points' || sectionKey === 'place_prices'
  const [placePrices, setPlacePrices] = useState(() => toPriceMap(plan.place_prices))
  const [fromFile, setFromFile] = useState(false)      // a file brought prices for places
  const [hotel, setHotel] = useState(plan.hotel)
  const [branches, setBranches] = useState(() => {
    const all = plan.branches.map(toBranchDraft)
    if (!addFirst || sectionKey !== 'rooms') return all
    const i = Math.max(0, all.findIndex((b) => b.id === tab))
    return all.map((b, n) => (n === i && !b.room_types.length ? { ...b, room_types: [{ ...list.blank }] } : b))
  })
  const [store, setStore] = useState(plan.main_store)
  const [flat, setFlat] = useState(() => {
    if (!list || roomly) return []
    const all = plan[list.key].map(toDraft)
    return addFirst && !all.length ? [{ ...list.blank }] : all
  })
  const draft = { hotel, branches }
  const at = Math.max(0, branches.findIndex((b) => b.id === tab))
  const branch = branches[at]
  const patch = (i, changes) => setBranches((all) => all.map((b, n) => (n === i ? { ...b, ...changes } : b)))
  // room types live inside the branch being looked at; the other lists are the hotel's
  const rows = roomly ? branch.room_types : flat
  const setRows = roomly
    ? (next) => setBranches((all) => all.map((b, n) => (n === at ? { ...b, room_types: typeof next === 'function' ? next(b.room_types) : next } : b)))
    : setFlat
  const [err, setErr] = useState('')
  const [reading, setReading] = useState(false)
  const [read, setRead] = useState(null)        // what the last file held
  const sheet = !live && !!SHEETS[sectionKey]
  const takeFile = (file) => {
    setErr(''); setRead(null)
    if (!/\.(xlsx|csv)$/i.test(file.name)) return setErr('Please use a .xlsx or .csv file.')
    setReading(true)
    return readSetupFile(sectionKey, file)
      .then((r) => {
        const there = r.place_prices || []
        setRows((all) => mergeRows(all, r.rows, list.blank))
        if (there.length) { setPlacePrices((all) => mergePlacePrices(all, there)); setFromFile(true) }
        setRead({ name: file.name, count: r.rows.length, places: there.length, notes: r.notes })
      })
      .catch((e) => setErr(hospError(e))).finally(() => setReading(false))
  }
  const started = useRef(false)
  useEffect(() => {          // a file chosen before the editor opened
    if (firstFile && !started.current) { started.current = true; takeFile(firstFile) }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const needs = (r) => (sectionKey === 'menu' ? !String(r.price_kobo).trim() : sectionKey === 'stock' ? !r.kind : false)
  const lacking = sheet ? rows.filter(needs).length : 0
  const compact = (!!SHEETS[sectionKey] || sectionKey === 'staff') && !phone      // one line per item on a wide screen
  const fields = !list ? [] : live && sectionKey === 'stock' ? list.fields.filter(([k]) => ['name', 'kind', 'unit'].includes(k)) : fieldsFor(sectionKey, plan)
  // SETUP-REOPEN-1: what is already in the hotel and is not changed here
  const fixed = (r, k) => live && !!r.ref && (sectionKey === 'staff' || (sectionKey === 'stock' && k !== 'name'))
  const inUse = (r) => (live && sectionKey === 'rooms' && r.ref && locked?.[branch.id]?.[r.ref]) || 0
  const columns = live && sectionKey === 'stock' ? '1.7fr 1.2fr 1.1fr 40px' : sectionKey === 'menu' ? '2fr 1fr 1.35fr 1fr 40px' : sectionKey === 'staff' ? (plan.branches.length > 1 ? '1.3fr 1.6fr 1fr 1fr 40px' : '1.3fr 1.6fr 1fr 40px') : '1.7fr 1.2fr 1.1fr 1fr 1fr 40px'
  const grid = { display: 'grid', gridTemplateColumns: phone ? '1fr' : 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }
  const set = (i, k, v) => setRows((all) => all.map((r, n) => (n === i ? { ...r, [k]: v } : r)))
  // a line nobody typed anything into is dropped rather than reported as missing
  const typed = (lines) => lines.filter((r) => !list?.blank || Object.keys(list.blank).some((k) => String(r[k] ?? '') !== String(list.blank[k])))
  const save = () => {
    if (sectionKey === 'points') return onSave({ branches: branches.map(fromBranchDraft) })
    if (sectionKey === 'place_prices') {
      if (badPlacePrice(placePrices)) return setErr('Write amounts as numbers, for example 35000.')
      return onSave({ place_prices: fromPriceMap(placePrices) })
    }
    if (roomly && branches.some((b) => b.room_types.some(badMoney))) return setErr('Write amounts as numbers, for example 35000.')
    if (sectionKey === 'rules' && branches.some(badPercent)) return setErr('Write each percentage as a number from 0 to 100.')
    if (sectionKey === 'rules' && branches.some(badRuleNumber)) return setErr('Write amounts and hours as numbers, for example 35000.')
    if (sectionKey === 'hotel') return onSave({ hotel, branches: branches.map(fromBranchDraft) })
    if (sectionKey === 'rules') return onSave({ main_store: store, branches: branches.map(fromBranchDraft) })
    if (roomly) return onSave({ branches: branches.map((b) => fromBranchDraft({ ...b, room_types: sectionKey === 'rooms' ? typed(b.room_types) : b.room_types })) })
    if (rows.some(badMoney)) return setErr('Write amounts as numbers, for example 35000.')
    return onSave({ [list.key]: typed(rows).map(fromDraft), ...(fromFile ? { place_prices: fromPriceMap(placePrices) } : {}) })
  }
  const addBranch = () => setBranches((all) => [...all, newBranch(all)])
  return (
    <div style={{ padding: phone ? 0 : 20 }}>
      {sheet && <UploadBar section={sectionKey} busy={reading} onFile={takeFile} onError={setErr} listed={plan[sectionKey].length} />}
      {err && <div style={errBox} role="alert">{err}</div>}
      {read && (
        <div role="status" style={{ background: '#E5F4EA', color: '#1B5E36', borderRadius: 10, padding: '10px 14px', fontSize: 14, marginBottom: 12 }}>
          <b>{read.count} item{read.count === 1 ? '' : 's'} read from {read.name}.</b>{' '}
          {read.places > 0 && `${read.places} price${read.places === 1 ? '' : 's'} for your places read. `}
          {lacking ? `${lacking} need${lacking === 1 ? 's' : ''} ${sectionKey === 'menu' ? 'a price' : 'a kind'}. ` : ''}Check the list, then press Save.
          {read.notes.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18, color: '#8A5300' }}>{read.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </div>)}
      {sectionKey === 'hotel' && (
        <div>
          {!live && <div style={{ ...card, marginBottom: 12 }}>
            <div style={grid}>
              <Field id="sp-h-name" title="Hotel name" value={hotel.name} warn={!hotel.name} onChange={(v) => setHotel((h) => ({ ...h, name: v }))} />
              <Field id="sp-h-kind" title="Kind" type={[['hotel', 'Hotel'], ['shortlet', 'Shortlet']]} value={hotel.kind} onChange={(v) => setHotel((h) => ({ ...h, kind: v }))} />
            </div>
          </div>}
          {branches.map((b, i) => {
            const many = branches.length > 1
            const put = (k) => (v) => patch(i, { [k]: v })
            const f = (k, title, type, extra) => <Field id={`sp-b-${b.id}-${k}`} title={title} type={type} value={b[k]} onChange={put(k)} {...extra} />
            return (
              <fieldset key={b.id} style={{ ...card, margin: '0 0 12px', minWidth: 0 }}>
                <legend style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>{branchTitle(draft, i)}</legend>
                {many && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <b style={{ color: ds.dark }}>{branchTitle(draft, i)} branch</b>
                    {!live && <button type="button" style={{ border: 0, background: 'none', color: ds.tealDark, fontWeight: 700, cursor: 'pointer', minHeight: 44 }}
                      onClick={() => setBranches((all) => all.filter((_, n) => n !== i))} aria-label={`Remove ${branchTitle(draft, i)}`}>Remove</button>}
                  </div>)}
                <div style={grid}>
                  {f('name', many ? 'Branch name' : 'Branch name (optional)', undefined, { warn: many && !b.name })}
                  {f('city', 'City')}
                  {f('phone', 'Phone')}
                </div>
                <div style={{ marginTop: 12 }}>{f('address', 'Address')}</div>
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 10 }}>
                  {!live && [['kitchen', 'Kitchen'], ['bar', 'Bar'], ['minibars', 'Mini-bars']].map(([k, title]) => (
                    <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44, color: ds.dark, fontSize: 15 }}>
                      <input type="checkbox" checked={!!b[k]} onChange={(e) => patch(i, { [k]: e.target.checked })} />{title}</label>))}
                </div>
                <div style={{ ...grid, gridTemplateColumns: phone ? '1fr 1fr' : grid.gridTemplateColumns }}>
                  {f('check_in_time', 'Check-in time', 'time')}
                  {f('check_out_time', 'Check-out time', 'time')}
                </div>
                <div style={{ fontWeight: 700, fontSize: 14, color: ds.dark, margin: '14px 0 8px' }}>Account guests pay transfers into</div>
                <div style={grid}>
                  {f('bank_name', 'Bank')}
                  {f('account_number', 'Account number', 'number')}
                  {f('account_name', 'Account name')}
                </div>
              </fieldset>)
          })}
          {!live && branches.length < MAX_BRANCHES && <button type="button" style={{ ...btnG, minHeight: 44, marginBottom: 14 }} onClick={addBranch}><Plus size={16} aria-hidden="true" />Add a branch</button>}
        </div>)}
      {(roomly || selling || sectionKey === 'rules') && <BranchTabs plan={draft} value={branch.id} onChange={onTab} />}
      {sectionKey === 'points' && <PointsEditor key={branch.id} plan={plan} branch={branch} index={at} first={branches[0]} phone={phone} onPatch={(v) => patch(at, v)} />}
      {sectionKey === 'place_prices' && <PlacePricesEditor key={branch.id} plan={plan} branch={branch} phone={phone} prices={placePrices} onPrices={setPlacePrices} onGo={onGo} />}
      {sectionKey === 'rules' && (
        <RulesEditor key={branch.id} branch={branch} others={branches.filter((b) => b.id !== branch.id)} names={branches.map((b, i) => [b.id, branchTitle(draft, i)])} phone={phone}
          onPatch={(v) => patch(at, v)} onCopy={(ids, values) => ids.forEach((id) => patch(branches.findIndex((b) => b.id === id), values))}>
          {!live && branches.length > 1 && (
            <div role="radiogroup" aria-label="Main store, for all branches" style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 12 }}>
              <h3 style={{ margin: '0 0 8px', fontSize: 16, color: ds.dark }}>Main store, for all branches</h3>
              {STORES.map(([k, title, sub]) => <Check key={k} radio="sp-store" checked={store === k} onChange={() => setStore(k)} title={title} sub={sub} />)}
              <p style={{ fontSize: 14, color: ds.gray, margin: 0 }}>Each delivery can still go straight to the kitchen or bar.</p>
            </div>)}
        </RulesEditor>)}
      {list && rows.length === 0 && <div style={{ ...card, marginBottom: 12 }}><Empty {...emptyProps(sectionKey, () => setRows((all) => [...all, { ...list.blank }]), onRooms)} /></div>}
      {compact && rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: columns, gap: 10, padding: '0 8px 6px', fontSize: 13, color: ds.gray, fontWeight: 700 }}>
          {fields.map(([k, title]) => <span key={k}>{title}</span>)}<span />
        </div>)}
      {compact && rows.map((r, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: columns, gap: 10, alignItems: 'center', padding: '6px 8px', borderRadius: 10, background: needs(r) ? '#FFF9EC' : 'transparent' }}>
          {fields.map(([k, title, type]) => (fixed(r, k) ? <span key={k} style={{ fontSize: 14, color: ds.gray, overflowWrap: 'anywhere' }}>{k === 'branch' ? '' : k === 'kind' ? label(KINDS, r.kind) : k === 'unit' ? label(UNITS, r.unit) : r[k]}</span> : k === 'sell_price_kobo' && !['drink', 'shop'].includes(r.kind)
            ? <span key={k} style={{ fontSize: 14, color: ds.gray }}>Not sold</span> :
            <Field key={k} id={`sp-${sectionKey}-${i}-${k}`} title={title} type={type} jobs={jobs} value={r[k]} bare
              warn={(k === 'price_kobo' && !String(r[k]).trim()) || (k === 'kind' && !r[k])} onChange={(v) => set(i, k, v)} />))}
          {live && r.ref && sectionKey === 'staff' ? <span /> : <button type="button" style={{ border: 0, background: 'none', color: ds.tealDark, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            onClick={() => setRows((all) => all.filter((_, n) => n !== i))} aria-label={`Remove ${r.name || `line ${i + 1}`}`}><X size={16} aria-hidden="true" /></button>}
        </div>))}
      {list && !compact && rows.map((r, i) => (
        <div key={i} style={{ ...card, marginBottom: 12 }}>
          {sectionKey === 'prices' && <div style={{ marginBottom: 10 }}><b style={{ color: ds.dark }}>{r.name || `Room type ${i + 1}`}</b><div style={{ fontSize: 13, color: ds.gray }}>{r.count || 0} rooms</div></div>}
          <div style={grid}>
            {fields.filter(([k]) => (k !== 'sell_price_kobo' || ['drink', 'shop'].includes(r.kind)) && !(live && r.ref && sectionKey === 'rooms' && ['floor', 'prefix', 'start'].includes(k))).map(([k, title, type]) => (
              fixed(r, k) ? <div key={k}><span style={lab}>{title}</span><div style={{ color: ds.dark, overflowWrap: 'anywhere' }}>{k === 'kind' ? label(KINDS, r.kind) : k === 'unit' ? label(UNITS, r.unit) : r[k] || '—'}</div></div> :
              <Field key={k} id={`sp-${sectionKey}-${i}-${k}`} title={title} type={type} jobs={jobs} value={r[k]} warn={(k === 'price_kobo' && !String(r[k]).trim()) || (k === 'kind' && !r[k])} onChange={(v) => set(i, k, v)} />))}
          </div>
          {inUse(r) > 0 && <div style={{ background: '#FFF9EC', color: '#8A5300', borderRadius: 10, padding: '10px 12px', fontSize: 14, marginTop: 10 }}>{inUse(r)} room{inUse(r) === 1 ? ' has' : 's have'} guests or bookings, so this type cannot be removed or go below {inUse(r)} room{inUse(r) === 1 ? '' : 's'}.</div>}
          {list.add && !inUse(r) && !(live && r.ref && sectionKey === 'staff') && <button type="button" style={{ ...btnG, minHeight: 40, marginTop: 10 }} onClick={() => setRows((all) => all.filter((_, n) => n !== i))} aria-label={`Remove ${r.name || `line ${i + 1}`}`}><Trash2 size={15} aria-hidden="true" />Remove</button>}
        </div>))}
      {list?.add && rows.length > 0 && <button type="button" style={{ ...btnG, minHeight: 44, marginBottom: 14 }} onClick={() => setRows((all) => [...all, { ...list.blank }])}><Plus size={16} aria-hidden="true" />{list.add}</button>}
      {noteFor(sectionKey, live) && <p style={{ fontSize: 14, color: ds.gray, margin: '0 0 12px' }}>{noteFor(sectionKey, live)}{sectionKey === 'staff' && plan.branches.length > 1 ? ' Staff only see the branch they work at.' : ''}</p>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" style={{ ...disabled(btnP, busy), minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto', justifyContent: 'center' }} disabled={busy || reading} onClick={save}>{busy ? 'Saving…' : sectionKey === 'rules' ? 'Save rules' : 'Save'}</button>
        {onCancel && <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}

// ───────────── the screen ─────────────

function CountRow({ title, value }) {
  return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: `1px solid ${ds.border}`, color: ds.dark }}><span>{title}</span><b>{value}</b></div>
}

// SETUP-REOPEN-1: an open hotel's owner gets the reopened form; everyone else the sign-up one
export default function SetupPlan(props) {
  const [live, setLive] = useState(null)      // null = still asking
  useEffect(() => { getSetupLive().then((d) => setLive(d?.applies ? d : false)).catch(() => setLive(false)) }, [])
  if (live === null) return <Loading icon="hotel" text="Opening your setup…" />
  return live ? <SetupReopen start={live} onDone={props.onDone} /> : <SignupPlan {...props} />
}

function SignupPlan({ awaiting, onDone }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)        // section key being looked at
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState(null)        // chosen on the read view, handed to the editor
  const [tab, setTab] = useState(null)          // the branch being looked at
  const [addFirst, setAddFirst] = useState(false)   // opened from an empty section: start with one blank line

  const [changes, setChanges] = useState(null)    // for a created, waiting hotel: what the list says it does not have yet
  const [updated, setUpdated] = useState(null)

  const loadChanges = () => getSetupChanges().then((c) => setChanges(c?.applies ? c.changes : null)).catch(() => setChanges(null))
  useEffect(() => { getSetupPlan().then(setData).catch((e) => setErr(hospError(e))); loadChanges() }, [])

  if (!data) return err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="hotel" text="Opening your setup…" />

  const { plan, check, jobs } = data
  const waiting = check.sections.filter((s) => s.status === 'missing').length
  const current = check.sections.find((s) => s.key === open) || (phone ? null : check.sections.find((s) => s.status === 'missing') || check.sections[0])

  // open a section on the first branch that still needs something there
  const pick = (key) => {
    const first = check.sections.find((s) => s.key === key)?.problems[0]?.branch
    if (first) setTab(first)
    setOpen(key); setEditing(false); setFile(null); setAddFirst(false); setErr('')
  }
  const limit = check.room_limit
  const limitBox = limit && (
    <div role="alert" style={{ background: '#FFF1D6', color: '#8A5300', borderRadius: 12, padding: 16, marginBottom: 16 }}>
      <b>Your plan includes {limit.limit} rooms. You have listed {limit.listed}{limit.branches.length > 1 ? ` across ${limit.branches.length} branches` : ''}.</b>
      <div>Nothing will be created until the rooms fit your plan.</div>
      {limit.branches.length > 1 && (
        <div style={{ ...card, margin: '12px 0 0', color: ds.dark }}>
          {limit.branches.map((b) => <div key={b.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 0' }}><span>{b.name}</span><b>{b.rooms} rooms</b></div>)}
        </div>)}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
        <button type="button" style={{ ...btnG, minHeight: 44, width: phone ? '100%' : 'auto', justifyContent: 'center' }} onClick={() => pick('rooms')}>Change rooms</button>
        <a style={{ ...btnG, minHeight: 44, width: phone ? '100%' : 'auto', justifyContent: 'center', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
          href={`mailto:${limit.email}?subject=${encodeURIComponent(`More rooms for ${plan.hotel.name}`)}&body=${encodeURIComponent(`Hello Opsra, our setup lists ${limit.listed} rooms and our plan includes ${limit.limit}. Please upgrade our plan.`)}`}>Ask Opsra to upgrade</a>
      </div>
    </div>)
  const save = (values) => {
    setBusy(true); setErr('')
    saveSetupPlan(values).then((d) => { setData(d); setOpen(phone ? null : current.key); setEditing(false); setFile(null); setUpdated(null); loadChanges() }).catch((e) => setErr(hospError(e))).finally(() => setBusy(false))
  }
  const create = () => {
    setBusy(true); setErr('')
    createFromSetupPlan().then((r) => { setResult(r); setConfirm(false); loadChanges() }).catch((e) => setErr(hospError(e))).finally(() => setBusy(false))
  }

  const box = { ...card, maxWidth: 520, margin: '0 auto' }

  const update = () => {
    setBusy(true); setErr('')
    updateFromSetupPlan().then((r) => { setUpdated(r); return loadChanges() }).catch((e) => setErr(hospError(e))).finally(() => setBusy(false))
  }
  const changeBox = (changes || updated) && (
    <div role="region" aria-label="Check what changed" style={{ ...card, marginBottom: 16 }}>
      {updated && (
        <div role="status" style={{ background: updated.failed.length || updated.left ? '#FFF1D6' : '#E5F4EA', color: updated.failed.length || updated.left ? '#8A5300' : '#1B5E36', borderRadius: 10, padding: '10px 14px', fontSize: 14, marginBottom: changes ? 12 : 0 }}>
          <b>{updated.updated} change{updated.updated === 1 ? '' : 's'} made to your hotel.</b>
          {updated.failed.map((f, i) => <div key={i}>{f.item}: {f.why}</div>)}
          {updated.notes.map((n) => <div key={n}>{n}</div>)}
        </div>)}
      {changes && <>
        <h2 style={{ margin: '0 0 4px', fontSize: 17, color: ds.dark }}>{changes.length ? 'Check what changed' : 'Your hotel is up to date'}</h2>
        <p style={{ margin: '0 0 10px', fontSize: 14, color: ds.gray }}>{changes.length ? 'These are in your list but not in your hotel yet. Nothing is removed.' : 'It matches your list.'} Room prices and rules already set are changed on their own screens.</p>
        {changes.length > 0 && <ul style={{ margin: 0, padding: 0, listStyle: 'none', maxHeight: 320, overflowY: 'auto' }}>
          {changes.map((c, i) => <li key={i} style={{ padding: '8px 0', borderTop: `1px solid ${ds.border}`, color: ds.dark, fontSize: 15, overflowWrap: 'anywhere' }}>{changeText(c)}</li>)}
        </ul>}
        {changes.length > 0 && <><button type="button" style={{ ...disabled(btnP, busy), minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto', justifyContent: 'center', marginTop: 12 }} disabled={busy} onClick={update}><CircleCheck size={16} aria-hidden="true" />{busy ? 'Updating…' : 'Update my hotel'}</button>
        <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>Stock quantities still wait until you are approved and confirm them.</div></>}
      </>}
    </div>)

  if (result) {
    return (
      <div style={box}>
        <h2 style={{ margin: '0 0 8px', fontSize: 19, color: ds.dark }}>{result.failed.length ? 'Your hotel is partly set up' : 'Your hotel is set up'}</h2>
        <CountRow title="Created" value={`${result.created_total} record${result.created_total === 1 ? '' : 's'}`} />
        <CountRow title="Already there, left as it was" value={result.existing.length} />
        <CountRow title="Could not be created" value={result.failed.length} />
        {result.failed.length > 0 && <ul style={{ paddingLeft: 20, color: '#9B2C2C', fontSize: 14 }}>{result.failed.map((f, i) => <li key={i}><b>{f.item}</b>: {f.why}</li>)}</ul>}
        {result.notes.map((n) => <p key={n} style={{ fontSize: 14, color: '#8A5300' }}>{n}</p>)}
        <p style={{ fontSize: 14, color: ds.gray }}>Pressing Create again adds only what is missing. Nothing is made twice.</p>
        {awaiting && <div style={{ background: '#FFF1D6', color: '#8A5300', borderRadius: 10, padding: 14, fontWeight: 600, marginBottom: 14 }}>Waiting for Opsra to approve your hotel.</div>}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnP, minHeight: 44 }} onClick={onDone}>Go to my hotel</button>
          <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setResult(null); getSetupPlan().then(setData).catch(() => {}) }}>Back to review</button>
        </div>
      </div>
    )
  }

  if (confirm) {
    const t = check.totals
    return (
      <div style={box}>
        <h2 style={{ margin: '0 0 8px', fontSize: 19, color: ds.dark }}>Create your hotel?</h2>
        {err && <div style={errBox} role="alert">{err}</div>}
        {[['Branches', t.branches], ['Room types', t.room_types], ['Rooms', t.rooms], ['Sales points', t.points], ['Menu items', t.menu], ['Stock items', t.stock], ['Staff invites', t.staff]].map(([k, v]) => <CountRow key={k} title={k} value={v} />)}
        <p style={{ fontSize: 14, color: ds.gray }}>Anything you already have is left as it is. Each staff member gets an invite and sets their own password.{awaiting ? ' Bookings and sales stay closed until Opsra approves your hotel.' : ''}</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44 }} disabled={busy} onClick={create}>{busy ? 'Creating… this can take a minute' : 'Create my hotel'}</button>
          <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={() => setConfirm(false)}>Back to review</button>
        </div>
      </div>
    )
  }

  const heading = (
    <div style={{ marginBottom: 18 }}>
      <h1 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Review your hotel setup</h1>
      <div style={{ fontSize: 15, color: ds.gray, marginTop: 4 }}>{changes ? 'Your hotel is created and waiting for approval. Change your list here, then update your hotel.' : 'This is a draft. Check each section, then create it all at once.'}</div>
    </div>)

  const footer = !changes && (
    <div style={{ ...card, display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', marginTop: 18 }}>
      {waiting ? <CircleAlert size={24} aria-hidden="true" style={{ color: '#8A5300', flex: '0 0 auto' }} /> : <CircleCheck size={24} aria-hidden="true" style={{ color: '#1B7A43', flex: '0 0 auto' }} />}
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        <b style={{ color: ds.dark }}>{waiting ? `${waiting} section${waiting === 1 ? ' still needs' : 's still need'} something` : 'Everything needed is here'}</b>
        <div style={{ fontSize: 14, color: ds.gray }}>Nothing is created until you press the button. You can leave and come back; your draft is saved.</div>
      </div>
      <button type="button" style={{ ...disabled(btnP, !check.can_create), minHeight: 44, width: phone ? '100%' : 'auto', justifyContent: 'center' }} disabled={!check.can_create} onClick={() => { setErr(''); setConfirm(true) }}><CircleCheck size={16} aria-hidden="true" />Create my hotel</button>
    </div>)

  const rowStyle = (on) => ({ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', width: '100%', minHeight: 52, padding: '0 14px', borderRadius: 10, border: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, textAlign: 'left', color: ds.dark, background: on ? ds.mint : 'transparent', fontWeight: on ? 700 : 500 })
  const sectionList = (
    <nav aria-label="Setup sections" style={{ ...card, padding: 8, ...(phone ? {} : { flex: '0 0 360px' }) }}>
      {check.sections.map((s) => (
        <button key={s.key} type="button" aria-current={!phone && current.key === s.key ? 'page' : undefined} style={rowStyle(!phone && current.key === s.key)} onClick={() => pick(s.key)}>
          <Tile icon={ICONS[s.key]} on={!phone && current.key === s.key} />
          <span style={{ flex: 1, minWidth: 0 }}>{s.title}</span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Tag section={s} />{phone && <ChevronRight size={16} aria-hidden="true" />}</span>
        </button>))}
    </nav>)

  const problems = current && current.problems.length > 0 && (
    <ul style={{ listStyle: 'none', margin: 0, padding: phone ? '0 0 12px' : '12px 20px 0', color: '#8A5300', fontSize: 14 }}>
      {current.problems.slice(0, 5).map((p, i) => <li key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}><CircleAlert size={16} aria-hidden="true" style={{ flex: '0 0 auto' }} />{p.text}</li>)}
      {current.problems.length > 5 && <li>and {current.problems.length - 5} more</li>}
    </ul>)

  if (phone) {
    if (!current) return <div>{heading}{limitBox}{err && <div style={errBox} role="alert">{err}</div>}{changeBox}{sectionList}{footer}</div>
    return (
      <div>
        <button type="button" onClick={() => pick(null)} style={{ border: 0, background: 'none', padding: 0, minHeight: 44, fontSize: 15, color: ds.tealDark, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}><ChevronLeft size={16} aria-hidden="true" />All sections</button>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '4px 0 12px' }}><Tile icon={ICONS[current.key]} /><h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>{current.title}</h1></div>
        {err && <div style={errBox} role="alert">{err}</div>}
        {problems}
        {/* On a phone a section opens ready to type into */}
        <Editor key={current.key} sectionKey={current.key} plan={plan} jobs={jobs} phone busy={busy} tab={tab} onTab={setTab} onSave={save} onRooms={() => pick('rooms')} onGo={pick} />
      </div>
    )
  }

  return (
    <div>
      {heading}
      {limitBox}
      {changeBox}
      <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
        {sectionList}
        <div style={{ ...card, padding: 0, flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: `1px solid ${ds.border}` }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Tile icon={ICONS[current.key]} /><h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{current.title}</h2></div>
            {!editing && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setOpen(current.key); setFile(null); setAddFirst(false); setEditing(true) }}><Pencil size={15} aria-hidden="true" />Edit</button>}
          </div>
          {err && <div style={{ ...errBox, margin: '12px 20px 0' }} role="alert">{err}</div>}
          {problems}
          {editing
            ? <Editor key={current.key} sectionKey={current.key} plan={plan} jobs={jobs} phone={false} busy={busy} firstFile={file} addFirst={addFirst} tab={tab} onTab={setTab} onSave={save} onRooms={() => pick('rooms')} onGo={pick} onCancel={() => { setEditing(false); setFile(null) }} />
            : <>
                {SHEETS[current.key] && <div style={{ padding: '16px 20px 0' }}><UploadBar section={current.key} listed={plan[current.key].length} onError={setErr} onFile={(f) => { setOpen(current.key); setFile(f); setAddFirst(false); setEditing(true) }} /></div>}
                <Reading section={current} plan={plan} phone={false} tab={tab} onTab={setTab} onRooms={() => pick('rooms')} onAdd={() => { setOpen(current.key); setFile(null); setAddFirst(true); setEditing(true) }} />{NOTES[current.key] && <div style={{ padding: '16px 20px', fontSize: 14, color: ds.gray }}>{NOTES[current.key]}</div>}</>}
        </div>
      </div>
      {footer}
    </div>
  )
}
