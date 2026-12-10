/**
 * frontend/src/modules/hospitality/PrepTab.jsx
 * KITCHEN-1: Restaurant & Bar > Prep. Bases and cooked batches the kitchen prepares ahead: make a batch (ingredients leave
 * stock), throw away what is left over or spoiled, and the record of both. Owners and managers also see what it all costs;
 * cooks see no money (the server leaves it out).
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Search, Pencil, Trash2, CookingPot, Minus, Calendar, TriangleAlert } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled, naira } from '../inventory/stockUi'
import { QuietTabs, Drop, Radios } from './toolbarUi'
import { Pager, ListFrame, RowMenu } from './listUi'
import { headRow, bodyRow, clip } from './listStyles'
import { Panel, Field, ErrorBox, Note, Choices, OWED } from '../accounts/accountsUi'
import { num, UNIT_CHOICES } from './stockUnits'
import { PREP_CHIPS, UNIT_TEXT, amount, baseQty, costPer, listed, needs, prepShown, shownQty, unitFor } from './kitchenLogic'
import {
  getPrepared, createPrepared, updatePrepared, makePrepared, throwPrepared, getPrepLog, getStockItems, hospError,
} from '../../services/hospitality.service'

const PAGE = 25
const tap = { minHeight: 44 }
const full = { ...inp, ...tap, width: '100%', boxSizing: 'border-box' }
const outline = { ...btnG, whiteSpace: 'nowrap', minHeight: 34, padding: '0 12px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }
const dots = { border: 0, background: 'none', cursor: 'pointer', width: 34, height: 34, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: ds.gray }
const REASONS = [{ key: 'past_date', label: 'Past date' }, { key: 'spoilt', label: 'Spoilt' }, { key: 'burnt', label: 'Burnt' }, { key: 'other', label: 'Other' }]
const PERIODS = [[7, 'Last 7 days'], [31, 'Last 31 days'], [92, 'Last 3 months']]
const day = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const when = (iso) => {
  if (!iso) return '—'
  const d = new Date(iso)
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? `Today, ${time}` : day(d.toLocaleDateString('en-CA'))
}
const pill = (bg, color, text) => <span style={{ background: bg, color, borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>

function keeps(i) {
  if (i.status === 'past') return pill('#FDECEC', '#9B1C1C', 'Past date')
  if (i.status === 'today') return pill('#FFF1D6', '#7A5300', 'Use today')
  if (i.status === 'low') return pill('#FFF1D6', '#7A5300', i.on_hand <= 0 ? 'None left' : 'Running low')
  return i.use_by ? pill('#E3F4EA', '#136B3A', `Use by ${day(i.use_by)}`) : <span style={{ color: ds.gray }}>—</span>
}
const costText = (i) => { const c = costPer(i.cost_each, i.unit); return c ? `${naira(c[0])}${c[1] ? ` / ${c[1]}` : ''}` : '—' }
const kindLine = (i) => `${i.style === 'batch' ? 'Cooked batch' : 'Base'} · ${i.yield_label} per batch`

function Stepper({ label, value, onChange, min = 1, max = 50 }) {
  const b = (off) => disabled({ ...btnG, width: 44, height: 44, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }, off)
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <b style={{ fontSize: 14 }}>{label}</b>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button type="button" aria-label="One fewer" style={b(value <= min)} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={18} aria-hidden="true" /></button>
        <span aria-live="polite" style={{ minWidth: 36, textAlign: 'center', fontSize: 20, fontWeight: 800 }}>{value}</span>
        <button type="button" aria-label="One more" style={b(value >= max)} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={18} aria-hidden="true" /></button>
      </div>
    </div>)
}

/* ------------------------------------------------------------------ make a batch */
function MakePanel({ property, item, money, phone, onClose, onDone }) {
  const [batches, setBatches] = useState(1)
  const unit = unitFor(item.unit, item.yield_qty)
  const [typed, setTyped] = useState(null)          // null = what the batches usually give
  const out = typed === null ? shownQty(item.yield_qty * batches, unit) : typed
  const n = needs(item, batches)
  const outBase = baseQty(out, unit)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const per = money && n.total !== null && outBase > 0 ? costPer(n.total / outBase, item.unit) : null
  const [openedAt] = useState(() => Date.now())
  const useBy = item.keeps_days === null || item.keeps_days === undefined ? null : new Date(openedAt + item.keeps_days * 86400000).toLocaleDateString('en-CA')
  const off = busy || n.short.length > 0 || !(outBase > 0)
  const save = async () => {
    setBusy(true); setFail('')
    try {
      await makePrepared(property.id, item.id, { batches, quantity: out, unit })
      onDone(`${amount(outBase, item.unit, true)} of ${item.name} added.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  const box = (label, value) => <div><div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 700 }}>{label}</div><div style={{ fontSize: 19, fontWeight: 800 }}>{value}</div></div>
  return (
    <Panel title={`Make ${item.name}`} onClose={onClose} isMobile={phone}
      footer={<><button type="button" style={disabled({ ...btnP, ...tap, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, ...(phone ? { flex: 1 } : {}) }, off)} disabled={off} onClick={save}><CookingPot size={16} aria-hidden="true" />{busy ? 'Saving…' : 'Save batch'}</button>
        {!phone && <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button>}</>}>
      <ErrorBox>{fail}</ErrorBox>
      <div style={{ color: ds.gray, fontSize: 13.5, marginTop: -6 }}>One batch usually gives {item.yield_label}</div>
      <Stepper label="How many batches?" value={batches} onChange={(v) => { setBatches(v); setTyped(null) }} />
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, overflow: 'hidden', flex: 'none' }}>
        {n.lines.map((l) => (
          <div key={l.product_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '9px 12px', borderBottom: `1px solid ${ds.border}`, fontSize: 14 }}>
            <div style={{ minWidth: 0 }}><b>{l.label}</b>
              <div style={{ fontSize: 12.5, color: l.short ? OWED : ds.gray, fontWeight: l.short ? 700 : 400 }}>{l.short ? 'Only ' : ''}{amount(l.in_stock, l.unit, l.prepared)} in stock</div></div>
            <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b>{amount(l.need, l.unit, l.prepared)}</b>
              {money && <div style={{ fontSize: 12.5, color: ds.gray }}>{l.cost === null || l.cost === undefined ? 'no cost yet' : naira(l.cost)}</div>}</div>
          </div>))}
      </div>
      <Field label={`How much came out? (${UNIT_TEXT[unit]})`}>
        <input inputMode="decimal" style={full} value={out} onChange={(e) => setTyped(num(e.target.value, unit === 'kg' || unit === 'l'))} />
      </Field>
      {n.short.length > 0 && <Note icon={TriangleAlert}>Not enough {listed(n.short.map((s) => s.toLowerCase()))} for {batches} batch{batches === 1 ? '' : 'es'}. {batches > 1 ? 'Make fewer, or ask' : 'Ask'} for the new stock to be added first.</Note>}
      {(money || useBy) && (
        <div style={{ background: '#F5F8FE', border: '1px solid #D6E2FA', borderRadius: 12, padding: 14, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          {money && box('Ingredients used', n.total === null ? '—' : naira(n.total))}
          {money && box(item.unit === 'pcs' ? 'Each portion costs' : `Cost per ${per?.[1] || 'unit'}`, per ? naira(per[0]) : '—')}
          {useBy && box('Use by', day(useBy))}
        </div>)}
      <div style={{ fontSize: 13.5, color: ds.gray }}>Saving takes these ingredients out of kitchen stock. {item.name} goes from <b style={{ color: ds.dark }}>{item.on_hand_label}</b> to <b style={{ color: ds.dark }}>{amount(item.on_hand + outBase, item.unit, true)}</b>.</div>
    </Panel>)
}

/* ------------------------------------------------------------------ throw away */
function ThrowPanel({ property, item, phone, onClose, onDone }) {
  const unit = unitFor(item.unit, item.on_hand)
  const start = item.expired_qty || (item.unit === 'pcs' ? 1 : item.on_hand)
  const [typed, setTyped] = useState(shownQty(Math.min(start, item.on_hand), unit))
  const [reason, setReason] = useState(item.expired_qty ? 'past_date' : 'spoilt')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const qty = baseQty(typed, unit)
  const off = busy || !(qty > 0) || qty > item.on_hand || (reason === 'other' && !note.trim())
  const save = async () => {
    setBusy(true); setFail('')
    try {
      await throwPrepared(property.id, item.id, { quantity: typed, unit, reason, ...(note.trim() ? { note: note.trim() } : {}) })
      onDone(`${amount(qty, item.unit, true)} of ${item.name} thrown away.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Panel title={`Throw away ${item.name}`} onClose={onClose} isMobile={phone}
      footer={<><button type="button" style={disabled({ ...btnP, ...tap, background: '#B42318', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, ...(phone ? { flex: 1 } : {}) }, off)} disabled={off} onClick={save}><Trash2 size={16} aria-hidden="true" />{busy ? 'Saving…' : `Throw away ${qty > 0 ? amount(qty, item.unit, true) : ''}`}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Keep it</button></>}>
      <ErrorBox>{fail}</ErrorBox>
      <div style={{ fontSize: 14 }}><b>{item.on_hand_label}</b> in the kitchen{item.expired_qty ? <>, of which <b>{amount(item.expired_qty, item.unit, true)}</b> past the use-by date</> : ''}.</div>
      {unit === 'portion'
        ? <Stepper label="How many to throw away?" value={qty || 1} max={item.on_hand} onChange={(v) => setTyped(String(v))} />
        : <Field label={`How much to throw away? (${UNIT_TEXT[unit]})`}><input inputMode="decimal" style={full} value={typed} onChange={(e) => setTyped(num(e.target.value, true))} /></Field>}
      <Choices label="Why?" options={REASONS} value={reason} onChange={setReason} />
      <Field label={reason === 'other' ? 'What happened?' : 'Note (optional)'}><input style={full} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {item.cost_each !== null && item.cost_each !== undefined && qty > 0 && <div style={{ fontSize: 14 }}>This is <b style={{ color: OWED }}>{naira(item.cost_each * qty)}</b> of food. It shows in the waste figures.</div>}
    </Panel>)
}

/* ------------------------------------------------------------------ set up a prepared item */
const asLine = (l) => { const unit = l.unit === 'pcs' ? (l.prepared ? 'portion' : 'pcs') : unitFor(l.unit, l.quantity); return { product_id: l.product_id, label: l.label, base: l.unit, prepared: l.prepared, quantity: shownQty(l.quantity, unit), unit } }

function ItemPanel({ property, item, options, phone, onClose, onDone }) {
  const first = item ? unitFor(item.unit, item.yield_qty) : 'portion'
  const [f, setF] = useState(() => ({
    name: item?.name || '', style: item?.style || 'base', unit: first,
    yield_qty: item ? shownQty(item.yield_qty, first) : '', keeps: item?.keeps_days ?? '',
    low: item?.low_at ? shownQty(item.low_at, first) : '', lines: (item?.lines || []).map(asLine),
  }))
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const left = options.filter((o) => o.product_id !== item?.product_id && !f.lines.some((l) => l.product_id === o.product_id))
  const add = (id) => {
    const o = options.find((x) => x.product_id === id)
    if (!o) return
    const unit = o.unit === 'pcs' ? (o.prepared ? 'portion' : 'pcs') : UNIT_CHOICES[o.unit][0][0]
    set({ lines: [...f.lines, { product_id: o.product_id, label: o.label, base: o.unit, prepared: o.prepared, quantity: '', unit }] })
    setPick('')
  }
  const unitsOf = (l) => (l.base === 'pcs' ? [[l.prepared ? 'portion' : 'pcs', l.prepared ? 'portions' : 'pieces']] : UNIT_CHOICES[l.base])
  const used = f.lines.filter((l) => Number(l.quantity) > 0)
  const off = busy || !f.name.trim() || !(Number(f.yield_qty) > 0) || used.length === 0
  const outUnits = item ? (item.unit === 'pcs' ? ['portion'] : item.unit === 'g' ? ['kg', 'g'] : ['l', 'ml']) : ['portion', 'kg', 'g', 'l', 'ml']
  const decimals = f.unit === 'kg' || f.unit === 'l'
  const save = async () => {
    setBusy(true); setFail('')
    const body = { name: f.name.trim(), style: f.style, unit: f.unit, yield_qty: f.yield_qty, keeps_days: f.keeps === '' ? null : Number(f.keeps),
      low_at: Number(f.low) > 0 ? f.low : null, lines: used.map((l) => ({ product_id: l.product_id, quantity: l.quantity, unit: l.unit })) }
    try {
      if (item) await updatePrepared(property.id, item.id, body); else await createPrepared(property.id, body)
      onDone(item ? 'Saved.' : `${body.name} added. Tap Make when the kitchen has prepared it.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Panel title={item ? `Edit ${item.name}` : 'New prepared item'} onClose={onClose} isMobile={phone}
      footer={<><button type="button" style={disabled({ ...btnP, ...tap, ...(phone ? { flex: 1 } : {}) }, off)} disabled={off} onClick={save}>{busy ? 'Saving…' : 'Save item'}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button></>}>
      <ErrorBox>{fail}</ErrorBox>
      <Field label="Name"><input style={full} maxLength={80} placeholder="e.g. Stew base" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Choices label="What is it?" options={[{ key: 'base', label: 'Base used in dishes' }, { key: 'batch', label: 'Cooked batch served in portions' }]} value={f.style} onChange={(style) => set({ style })} />
      <div style={{ display: 'grid', gap: 8 }}>
        <b style={{ fontSize: 13, color: ds.gray }}>Ingredients for one batch</b>
        {f.lines.map((l, i) => {
          const change = (patch) => set({ lines: f.lines.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
          return (
            <div key={l.product_id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ ...clip, flex: 1, fontSize: 14, fontWeight: 700 }}>{l.label}</span>
              <input aria-label={`Amount of ${l.label}`} inputMode="decimal" style={{ ...inp, ...tap, width: 76, textAlign: 'right' }} value={l.quantity} onChange={(e) => change({ quantity: num(e.target.value, true) })} />
              <select aria-label={`Unit for ${l.label}`} style={{ ...inp, ...tap, width: 96 }} value={l.unit} onChange={(e) => change({ unit: e.target.value })}>{unitsOf(l).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
              <button type="button" aria-label={`Remove ${l.label}`} style={{ ...dots, width: 40, height: 44 }} onClick={() => set({ lines: f.lines.filter((_, j) => j !== i) })}><Trash2 size={16} aria-hidden="true" /></button>
            </div>)
        })}
        {options.length === 0 ? <span style={{ fontSize: 13.5, color: ds.gray }}>Add your ingredients on the Stock tab first.</span> : left.length > 0 && (
          <select aria-label="Add an ingredient" style={full} value={pick} onChange={(e) => add(e.target.value)}>
            <option value="">Add an ingredient…</option>{left.map((o) => <option key={o.product_id} value={o.product_id}>{o.label}</option>)}</select>)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
        <Field label="One batch makes"><input inputMode="decimal" style={full} value={f.yield_qty} onChange={(e) => set({ yield_qty: num(e.target.value, decimals) })} /></Field>
        <Field label="Counted in"><select style={full} value={f.unit} onChange={(e) => set({ unit: e.target.value })}>{outUnits.map((u) => <option key={u} value={u}>{UNIT_TEXT[u]}</option>)}</select></Field>
        <Field label="Keeps for (days)"><input inputMode="numeric" style={full} placeholder="optional" value={f.keeps} onChange={(e) => set({ keeps: num(e.target.value) })} /></Field>
      </div>
      <Field label={`Tell me when it is at or below (${UNIT_TEXT[f.unit]}, optional)`}><input inputMode="decimal" style={{ ...full, maxWidth: 220 }} value={f.low} onChange={(e) => set({ low: num(e.target.value, decimals) })} /></Field>
    </Panel>)
}

/* ------------------------------------------------------------------ made and thrown away */
function History({ property, q, days, phone, setErr, head }) {
  const [data, setData] = useState(null)
  const [page, setPage] = useState(1)
  const [seen, setSeen] = useState(`${q}|${days}`)
  if (seen !== `${q}|${days}`) { setSeen(`${q}|${days}`); setPage(1) }
  useEffect(() => { getPrepLog(property.id, days).then(setData).catch((e) => setErr(hospError(e))) }, [property.id, days, setErr])
  if (!data) return <div style={{ color: ds.gray }}>Loading…</div>
  const word = q.trim().toLowerCase()
  const rows = data.rows.filter((r) => !word || `${r.label} ${r.by || ''} ${r.what}`.toLowerCase().includes(word))
  const now = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)))
  const part = rows.slice((now - 1) * PAGE, now * PAGE)
  const money = 'made_value' in data
  const grid = `110px minmax(130px,1.4fr) minmax(170px,1.4fr) 110px ${money ? '100px ' : ''}minmax(90px,1fr)`
  const share = money && data.made_value > 0 ? Math.round((data.thrown_value / data.made_value) * 1000) / 10 : null
  const tag = (r) => (r.action === 'thrown' ? pill('#FDECEC', '#9B1C1C', r.what) : pill('#EEF0F4', '#3B4254', r.what))
  const value = (r) => (r.value === null || r.value === undefined ? '—' : <b style={{ color: r.action === 'thrown' ? OWED : ds.dark }}>{naira(r.value)}</b>)
  return (
    <ListFrame height={phone ? null : 'max(420px, calc(100dvh - 230px))'}>
      {head}
      {money && <div style={{ display: 'flex', gap: '4px 24px', flexWrap: 'wrap', padding: '10px 16px', borderBottom: `1px solid ${ds.border}`, fontSize: 13.5, color: ds.gray }}>
        <span>Made: <b style={{ color: ds.dark }}>{naira(data.made_value)}</b></span>
        <span>Thrown away: <b style={{ color: OWED }}>{naira(data.thrown_value)}</b>{share !== null ? ` (${share}% of what was made)` : ''}</span></div>}
      {!phone && <div style={headRow(grid)}><span>When</span><span>Item</span><span>What happened</span><span>Amount</span>{money && <span>Value</span>}<span>By</span></div>}
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
        {rows.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{data.rows.length === 0 ? 'Nothing made or thrown away in this time.' : 'Nothing matches that.'}</p>}
        {part.map((r, i) => (phone ? (
          <div key={`${r.when}-${i}`} style={{ padding: '10px 12px', borderBottom: `1px solid ${ds.border}`, fontSize: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{r.label}</b>{money && value(r)}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4, color: ds.gray, fontSize: 12.5 }}>{tag(r)}<span>{r.quantity_label} · {when(r.when)}{r.by ? ` · ${r.by}` : ''}</span></div>
          </div>
        ) : (
          <div key={`${r.when}-${i}`} style={bodyRow(grid, 44)}>
            <span style={{ color: ds.gray, fontSize: 13 }}>{when(r.when)}</span>
            <b style={clip}>{r.label}</b>
            <span style={{ minWidth: 0, overflow: 'hidden' }}>{tag(r)}</span>
            <span>{r.quantity_label}</span>
            {money && <span>{value(r)}</span>}
            <span style={clip}>{r.by || '—'}</span>
          </div>)))}
      </div>
      <Pager page={now} size={PAGE} total={rows.length} noun={rows.length === 1 ? 'record' : 'records'} onPage={setPage} numbers={!phone} />
    </ListFrame>)
}

/* ------------------------------------------------------------------ the tab */
export default function PrepTab({ property, canManage, setErr }) {
  const phone = useIsMobile()
  const [items, setItems] = useState(null)
  const [options, setOptions] = useState([])
  const [view, setView] = useState('items')
  const [chip, setChip] = useState('all')
  const [q, setQ] = useState('')
  const [days, setDays] = useState(31)
  const [page, setPage] = useState(1)
  const [win, setWin] = useState(null)          // { type: 'make' | 'throw' | 'edit' | 'new', item? }
  const [msg, setMsg] = useState('')
  const load = useCallback(() => {
    getPrepared(property.id).then(setItems).catch((e) => { setItems([]); setErr(hospError(e)) })
    if (canManage) getStockItems(property.id).then((r) => setOptions(r.filter((i) => i.kind === 'ingredient'))).catch(() => {})
  }, [property.id, canManage, setErr])
  useEffect(() => { load() }, [load])
  const done = (text) => { setWin(null); setErr(''); setMsg(text); load() }
  const open = (type, item) => { setMsg(''); setWin({ type, item }) }
  const all = items || []
  const shown = prepShown(all, chip, q)
  const now = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE)))
  const part = shown.slice((now - 1) * PAGE, now * PAGE)
  const money = all.some((i) => 'cost_each' in i)
  const grid = `minmax(160px,1.6fr) 120px ${money ? '110px ' : ''}110px 140px 180px`
  const chips = PREP_CHIPS.map(([id, label]) => [id, label, prepShown(all, id, '').length])

  const menu = (i) => [
    { key: 'make', label: 'Make a batch', icon: <CookingPot size={15} />, run: () => open('make', i) },
    ...(i.on_hand > 0 ? [{ key: 'throw', label: 'Throw away', icon: <Trash2 size={15} />, run: () => open('throw', i), danger: true }] : []),
    ...(canManage ? [{ key: 'edit', label: 'Edit', icon: <Pencil size={15} />, run: () => open('edit', i) }] : []),
  ]
  const mainButton = (i, style) => (i.status === 'past' && i.on_hand > 0
    ? <button type="button" style={{ ...outline, color: '#B42318', ...style }} onClick={() => open('throw', i)}><Trash2 size={15} aria-hidden="true" />Throw away</button>
    : <button type="button" style={{ ...outline, ...style }} onClick={() => open('make', i)}><CookingPot size={15} aria-hidden="true" />Make</button>)

  const head = (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', ...(view === 'log' && !phone ? { padding: '10px 12px', borderBottom: `1px solid ${ds.border}` } : {}) }}>
      <div role="group" aria-label="Show" style={{ display: 'flex', gap: 2, padding: 3, background: '#EEF0F4', borderRadius: 10, ...(phone ? { flex: '1 1 100%' } : {}) }}>
        {[['items', 'Prepared items'], ['log', 'Made and thrown away']].map(([k, t]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => { setView(k); setQ(''); setMsg('') }}
            style={{ flex: phone ? 1 : 'none', minHeight: 34, padding: '0 12px', border: 0, borderRadius: 7, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, background: view === k ? '#fff' : 'transparent', color: view === k ? ds.dark : ds.gray }}>{t}</button>))}
      </div>
      <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
        <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
        <input aria-label={view === 'log' ? 'Search item or person' : 'Search base or batch'} placeholder={view === 'log' ? 'Search item or person' : 'Search base or batch'} value={q} maxLength={60}
          onChange={(e) => { setQ(e.target.value); setPage(1) }} style={{ ...inp, width: '100%', minHeight: 38, boxSizing: 'border-box', paddingLeft: 36 }} />
      </div>
      {view === 'log' && (
        <Drop label={PERIODS.find(([d]) => d === days)[1]} icon={<Calendar size={14} aria-hidden="true" />} width={200}>
          {(close) => <Radios name="Period" value={days} items={PERIODS} onChange={(v) => { setDays(v); close() }} />}
        </Drop>)}
      {view === 'items' && canManage && <button type="button" style={{ ...btnP, minHeight: 36, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => open('new')}><Plus size={16} aria-hidden="true" />New prepared item</button>}
    </div>)

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {(view === 'items' || phone) && head}
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      {view === 'log' ? <History property={property} q={q} days={days} phone={phone} setErr={setErr} head={phone ? null : head} />
        : !items ? <div style={{ color: ds.gray }}>Loading…</div> : (
          <>
            <QuietTabs label="Filter" items={chips} value={chip} onChange={(v) => { setChip(v); setPage(1); setMsg('') }} phone={phone} />
            <ListFrame height={phone ? null : 'max(420px, calc(100dvh - 270px))'}>
              {!phone && <div style={headRow(grid)}><span>Item</span><span>In the kitchen</span>{money && <span>Cost each</span>}<span>Last made</span><span>Keeps</span><span /></div>}
              <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
                {shown.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{all.length === 0
                  ? (canManage ? 'Nothing here yet. Add a base or a cooked batch your kitchen prepares ahead.' : 'Nothing here yet. A manager sets up the bases and batches.')
                  : 'Nothing matches that.'}</p>}
                {part.map((i) => (phone ? (
                  <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: `1px solid ${ds.border}` }}>
                    <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 15 }}>{i.name}</b>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4, fontSize: 13.5 }}>{i.on_hand_label}{money && <span style={{ color: ds.gray }}>{costText(i)}</span>}{keeps(i)}</div></div>
                    {mainButton(i, { minHeight: 44 })}
                    <RowMenu label={`More for ${i.name}`} items={menu(i)} buttonStyle={dots} />
                  </div>
                ) : (
                  <div key={i.id} style={bodyRow(grid, 56)}>
                    <span style={{ minWidth: 0 }}><span style={{ ...clip, display: 'block', fontWeight: 700 }}>{i.name}</span><span style={{ ...clip, display: 'block', fontSize: 12, color: ds.gray }}>{kindLine(i)}</span></span>
                    <strong>{i.on_hand_label}</strong>
                    {money && <span>{costText(i)}</span>}
                    <span style={{ color: ds.gray, fontSize: 13 }}>{when(i.last_made)}</span>
                    <span>{keeps(i)}</span>
                    <span style={{ display: 'flex', justifyContent: 'flex-end', gap: 4, alignItems: 'center' }}>{mainButton(i)}<RowMenu label={`More for ${i.name}`} items={menu(i)} buttonStyle={dots} /></span>
                  </div>)))}
              </div>
              <Pager page={now} size={PAGE} total={shown.length} noun={shown.length === 1 ? 'item' : 'items'} onPage={setPage} numbers={!phone} />
            </ListFrame>
          </>)}
      {win?.type === 'make' && <MakePanel property={property} item={win.item} money={money} phone={phone} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'throw' && <ThrowPanel property={property} item={win.item} phone={phone} onClose={() => setWin(null)} onDone={done} />}
      {(win?.type === 'new' || win?.type === 'edit') && <ItemPanel property={property} item={win.item || null} options={options} phone={phone} onClose={() => setWin(null)} onDone={done} />}
    </div>
  )
}
