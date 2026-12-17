/**
 * frontend/src/modules/hospitality/PrepTab.jsx
 * KITCHEN-1: Restaurant & Bar > Prep. Bases and cooked batches the kitchen prepares ahead: make a batch (ingredients leave
 * stock), throw away what is left over or spoiled, and the record of both. Owners and managers also see what it all costs;
 * cooks see no money (the server leaves it out).
 */
import Loading from '../../components/Loading'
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
import { PREP_CHIPS, UNIT_TEXT, HISTORY_FILTERS, amount, baseQty, batchWord, costPer, historyShown, listed, makeToday, needs, prepShown, shownQty, todayLine, unitFor, usedText, yieldCheck } from './kitchenLogic'
import {
  getPrepared, createPrepared, updatePrepared, makePrepared, throwPrepared, archivePrepared, getPrepLog, getStockItems, hospError,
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
const kindLine = (i) => `One batch gives ${i.yield_label}`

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
function MakePanel({ property, item, money, phone, startBatches, onClose, onDone, onStock }) {
  const [batches, setBatches] = useState(startBatches || 1)
  const [note, setNote] = useState('')
  const unit = unitFor(item.unit, item.yield_qty)
  const [typed, setTyped] = useState(null)          // null = what the batches usually give
  const out = typed === null ? shownQty(item.yield_qty * batches, unit) : typed
  const n = needs(item, batches)
  const outBase = baseQty(out, unit)
  const check = yieldCheck(item.yield_qty * batches, outBase, item.unit)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const per = money && n.total !== null && outBase > 0 ? costPer(n.total / outBase, item.unit) : null
  const [openedAt] = useState(() => Date.now())
  const useBy = item.keeps_days === null || item.keeps_days === undefined ? null : new Date(openedAt + item.keeps_days * 86400000).toLocaleDateString('en-CA')
  const off = busy || n.short.length > 0 || !(outBase > 0)
  const save = async () => {
    setBusy(true); setFail('')
    try {
      await makePrepared(property.id, item.id, { batches, quantity: out, unit, ...(note.trim() ? { note: note.trim() } : {}) })
      onDone(`${amount(outBase, item.unit, true)} of ${item.name} added.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  const box = (label, value) => <div><div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 700 }}>{label}</div><div style={{ fontSize: 19, fontWeight: 800 }}>{value}</div></div>
  return (
    <Panel title={`Make ${item.name}`} onClose={onClose} isMobile={phone}
      footer={<><button type="button" style={disabled({ ...btnP, ...tap, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, ...(phone ? { flex: 1 } : {}) }, off)} disabled={off} onClick={save}><CookingPot size={16} aria-hidden="true" />{busy ? 'Saving…' : `Make ${batchWord(batches)}`}</button>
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
      {check && <Note icon={TriangleAlert}>{batchWord(batches)} should give {amount(item.yield_qty * batches, item.unit, true)}. You entered {amount(outBase, item.unit, true)}, which is {check.text}. You can save it as it is.{check.fewer ? ' A note helps the manager.' : ''}</Note>}
      {(check || note) && <Field label="Note (optional)"><input style={full} maxLength={200} placeholder="e.g. Pot was smaller" value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      {n.short.length > 0 && <Note icon={TriangleAlert}>Not enough {listed(n.short.map((s) => s.toLowerCase()))} for {batches} batch{batches === 1 ? '' : 'es'}. {batches > 1 ? 'Make fewer, or ' : ''}<button type="button" onClick={onStock} style={{ border: 0, background: 'none', padding: 0, color: ds.teal, fontWeight: 800, cursor: 'pointer', font: 'inherit' }}>add stock first</button>.</Note>}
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

function ItemPanel({ property, item, options, phone, canArchive, onOpenMenu, onClose, onDone }) {
  const [sure, setSure] = useState(false)
  const first = item ? unitFor(item.unit, item.yield_qty) : 'portion'
  const [f, setF] = useState(() => ({
    name: item?.name || '', style: item?.style || 'base', unit: first,
    yield_qty: item ? shownQty(item.yield_qty, first) : '', keeps: item?.keeps_days ?? '',
    low: item?.low_at ? shownQty(item.low_at, first) : '', keep: item?.keep_ready ? shownQty(item.keep_ready, first) : '', lines: (item?.lines || []).map(asLine),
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
      low_at: Number(f.low) > 0 ? f.low : null, keep_ready: Number(f.keep) > 0 ? f.keep : null, lines: used.map((l) => ({ product_id: l.product_id, quantity: l.quantity, unit: l.unit })) }
    try {
      let made = null
      if (item) await updatePrepared(property.id, item.id, body); else made = await createPrepared(property.id, body)
      onDone(item ? 'Saved.' : `${body.name} added.`, made)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Panel title={item ? `Edit ${item.name}` : 'New prepared item'} onClose={onClose} isMobile={phone}
      footer={<><button type="button" style={disabled({ ...btnP, ...tap, ...(phone ? { flex: 1 } : {}) }, off)} disabled={off} onClick={save}>{busy ? 'Saving…' : 'Save item'}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button></>}>
      <ErrorBox>{fail}</ErrorBox>
      <Field label="Name"><input style={full} maxLength={80} placeholder="e.g. Stew base" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <div style={{ display: 'grid', gap: 8 }}>
        <b style={{ fontSize: 13, color: ds.gray }}>What goes into one batch</b>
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
        <Field label="One batch gives"><input inputMode="decimal" style={full} value={f.yield_qty} onChange={(e) => set({ yield_qty: num(e.target.value, decimals) })} /></Field>
        <Field label="Measured in"><select style={full} value={f.unit} onChange={(e) => set({ unit: e.target.value })}>{outUnits.map((u) => <option key={u} value={u}>{UNIT_TEXT[u]}</option>)}</select></Field>
        <Field label="Use within (days)"><input inputMode="numeric" style={full} placeholder="optional" value={f.keeps} onChange={(e) => set({ keeps: num(e.target.value) })} /></Field>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : '1fr 1fr', gap: 10 }}>
        <Field label={`Running low at (${UNIT_TEXT[f.unit]}, optional)`}><input inputMode="decimal" style={full} value={f.low} onChange={(e) => set({ low: num(e.target.value, decimals) })} /></Field>
        <Field label={`Keep ready each day (${UNIT_TEXT[f.unit]}, optional)`}><input inputMode="decimal" style={full} value={f.keep} onChange={(e) => set({ keep: num(e.target.value, decimals) })} /></Field>
      </div>
      <div style={{ fontSize: 12.5, color: ds.gray, marginTop: -4 }}>Below the first number it shows as Running low. The second number puts it on the To make today list when it falls short.</div>
      {item && (
        <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, overflow: 'hidden' }}>
          <div style={{ padding: '9px 12px', background: '#F6F7FA', fontWeight: 800, fontSize: 14 }}>{usedText(item)}</div>
          {(item.used_in || []).map((u) => (
            <div key={`${u.kind}-${u.name}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 12px', borderTop: `1px solid ${ds.border}`, fontSize: 14 }}>
              <b>{u.name}</b><span style={{ color: ds.gray }}>{amount(u.quantity, item.unit, true)}{u.kind === 'prepared' ? ' per batch' : ''}</span></div>))}
          {onOpenMenu && <div style={{ padding: '8px 12px', borderTop: `1px solid ${ds.border}` }}><button type="button" onClick={onOpenMenu} style={{ border: 0, background: 'none', padding: 0, color: ds.teal, fontWeight: 800, cursor: 'pointer', font: 'inherit', fontSize: 13.5 }}>Open the Menu to change a recipe</button></div>}
        </div>)}
      {item && canArchive && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {!sure ? <button type="button" style={{ ...outline, color: '#B42318', minHeight: 40 }} onClick={() => setSure(true)}>Archive this item</button> : (
            <>
              <span style={{ fontSize: 13.5 }}>Take {item.name} out of Prep?</span>
              <button type="button" style={disabled({ ...btnP, background: '#B42318', minHeight: 40 }, busy)} disabled={busy} onClick={async () => {
                setBusy(true); setFail('')
                try { await archivePrepared(property.id, item.id); onDone(`${item.name} archived.`) } catch (e) { setFail(hospError(e)); setBusy(false); setSure(false) }
              }}>Yes, archive it</button>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setSure(false)}>Keep it</button>
            </>)}
          <span style={{ fontSize: 12.5, color: ds.gray, flex: '1 1 200px' }}>If a dish uses it, you are asked to take it out of that recipe first.</span>
        </div>)}
    </Panel>)
}

/* ------------------------------------------------------------------ made and thrown away */
function History({ property, q, days, phone, setErr, head }) {
  const [data, setData] = useState(null)
  const [page, setPage] = useState(1)
  const [kind, setKind] = useState('all')
  const [seen, setSeen] = useState(`${q}|${days}|${kind}`)
  if (seen !== `${q}|${days}|${kind}`) { setSeen(`${q}|${days}|${kind}`); setPage(1) }
  useEffect(() => { getPrepLog(property.id, days).then(setData).catch((e) => setErr(hospError(e))) }, [property.id, days, setErr])
  if (!data) return <div style={{ color: ds.gray }}><Loading list /></div>
  const rows = historyShown(data.rows, kind, q)
  const now = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)))
  const part = rows.slice((now - 1) * PAGE, now * PAGE)
  const money = 'made_value' in data
  const grid = `110px minmax(110px,0.9fr) minmax(180px,1.4fr) 100px 220px ${money ? '100px ' : ''}minmax(70px,0.6fr)`
  const share = money && data.made_value > 0 ? Math.round((data.thrown_value / data.made_value) * 1000) / 10 : null
  const tag = (r) => (r.action === 'thrown' ? pill('#FDECEC', '#9B1C1C', r.what) : pill('#EEF0F4', '#3B4254', r.what))
  const check = (r) => (r.check ? pill(r.check_tone === 'warn' ? '#FFF1D6' : '#EEF0F4', r.check_tone === 'warn' ? '#7A5300' : '#3B4254', r.check) : null)
  const extra = (r) => (r.used || r.note ? <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 4, lineHeight: 1.4 }}>{r.used ? `Used: ${r.used}` : ''}{r.used && r.note ? ' · ' : ''}{r.note || ''}</div> : null)
  const value = (r) => (r.value === null || r.value === undefined ? '—' : <b style={{ color: r.action === 'thrown' ? OWED : ds.dark }}>{naira(r.value)}</b>)
  return (
    <ListFrame height={phone ? null : 'max(420px, calc(100dvh - 230px))'}>
      {head}
      <div role="group" aria-label="Show" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '10px 12px', borderBottom: `1px solid ${ds.border}` }}>
        {HISTORY_FILTERS.map(([k, t]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} style={{ minHeight: 34, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, border: `1px solid ${kind === k ? ds.teal : ds.border}`, background: kind === k ? '#E8EFFD' : '#fff', color: kind === k ? ds.dark : ds.gray }}>{t}</button>)}
      </div>
      {money && <div style={{ display: 'flex', gap: '4px 24px', flexWrap: 'wrap', padding: '10px 16px', borderBottom: `1px solid ${ds.border}`, fontSize: 13.5, color: ds.gray }}>
        <span>Made: <b style={{ color: ds.dark }}>{naira(data.made_value)}</b></span>
        <span>Thrown away: <b style={{ color: OWED }}>{naira(data.thrown_value)}</b>{share !== null ? ` (${share}% of what was made)` : ''}</span></div>}
      {!phone && <div style={headRow(grid)}><span>When</span><span>Item</span><span>What happened</span><span>Amount</span><span>Check</span>{money && <span>Value</span>}<span>By</span></div>}
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
        {rows.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{data.rows.length === 0 ? 'Nothing made or thrown away in this time.' : 'Nothing matches that.'}</p>}
        {part.map((r, i) => (phone ? (
          <div key={`${r.when}-${i}`} style={{ padding: '10px 12px', borderBottom: `1px solid ${ds.border}`, fontSize: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{r.label}</b>{money && value(r)}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4, color: ds.gray, fontSize: 12.5 }}>{tag(r)}{check(r)}<span>{r.quantity_label} · {when(r.when)}{r.by ? ` · ${r.by}` : ''}</span></div>{extra(r)}
          </div>
        ) : (
          <div key={`${r.when}-${i}`} style={bodyRow(grid, r.used || r.note ? 62 : 44)}>
            <span style={{ color: ds.gray, fontSize: 13 }}>{when(r.when)}</span>
            <b style={clip}>{r.label}</b>
            <span style={{ minWidth: 0 }}>{tag(r)}{extra(r)}</span>
            <span>{r.quantity_label}</span>
            <span>{check(r) || <span style={{ color: ds.gray }}>—</span>}</span>
            {money && <span>{value(r)}</span>}
            <span style={clip}>{r.by || '—'}</span>
          </div>)))}
      </div>
      <Pager page={now} size={PAGE} total={rows.length} noun={rows.length === 1 ? 'record' : 'records'} onPage={setPage} numbers={!phone} />
    </ListFrame>)
}

/* ------------------------------------------------------------------ to make today, and the first-time path */
function TodayCard({ items, phone, onMake }) {
  return (
    <section aria-label="To make today" style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', background: '#F5F8FE', borderBottom: `1px solid ${ds.border}`, fontWeight: 800, fontSize: 14.5 }}>To make today · {items.length}</div>
      <div style={phone ? {} : { display: 'flex', flexWrap: 'wrap' }}>
        {items.map((i) => (
          <div key={i.id} style={{ flex: phone ? undefined : '1 1 320px', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${ds.border}` }}>
            <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 14.5 }}>{i.name}</b>
              <div style={{ fontSize: 12.5, color: i.on_hand <= 0 ? '#B42318' : ds.gray, fontWeight: i.on_hand <= 0 ? 700 : 400 }}>{todayLine(i)}</div></div>
            <button type="button" style={{ ...btnP, minHeight: 40, padding: '0 14px', whiteSpace: 'nowrap' }} onClick={() => onMake(i)}>Make {batchWord(i.make_today.batches)}</button>
          </div>))}
      </div>
    </section>)
}

function PathCard({ hasIngredients, count, phone, onStock, onNew }) {
  const link = { border: 0, background: 'none', padding: 0, color: ds.teal, fontWeight: 800, cursor: 'pointer', font: 'inherit' }
  const steps = [
    [hasIngredients ? 'done' : 'now', 'Add the ingredients', hasIngredients ? `${count} ingredient${count === 1 ? ' is' : 's are'} in your kitchen stock.` : 'Raw items go in Stock first.'],
    [hasIngredients ? 'now' : 'wait', 'Create the prepared item', 'Name it, say what goes into one batch, and how much one batch gives.'],
    ['wait', 'Use it in a dish (only for prepared items)', 'On the Menu, add it to the dishes that use it. Each sale then takes portions of it.'],
    ['wait', 'Make a batch each day', 'Opsra shows what to make today and takes the ingredients out of stock.'],
  ]
  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 640 }}>
      <div><h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>Set up your first prepared item</h2>
        <p style={{ margin: '6px 0 0', color: ds.gray, fontSize: 14, lineHeight: 1.5 }}>Prep is only for things your kitchen cooks ahead, like a stew base or a pot of rice. Dishes cooked to order from your stock need nothing here.</p></div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, overflow: 'hidden' }}>
        {steps.map(([state, title, text], n) => (
          <li key={title} style={{ display: 'flex', gap: 12, padding: 14, borderBottom: n < steps.length - 1 ? `1px solid ${ds.border}` : 0, opacity: state === 'wait' ? 0.6 : 1 }}>
            <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: '50%', flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, background: state === 'done' ? '#E3F5EA' : state === 'now' ? ds.teal : '#EEF0F4', color: state === 'done' ? '#176A3C' : state === 'now' ? '#fff' : '#8A91A0' }}>{state === 'done' ? '✓' : n + 1}</span>
            <span style={{ minWidth: 0 }}><b style={{ fontSize: 15 }}>{title}</b><span style={{ display: 'block', fontSize: 13.5, color: ds.gray, lineHeight: 1.45, marginTop: 2 }}>{text}</span></span>
          </li>))}
      </ol>
      {hasIngredients
        ? <button type="button" style={{ ...btnP, ...tap, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, ...(phone ? {} : { width: 240 }) }} onClick={onNew}><Plus size={16} aria-hidden="true" />New prepared item</button>
        : <button type="button" style={{ ...btnP, ...tap, ...(phone ? {} : { width: 240 }) }} onClick={onStock}>Add ingredients in Stock</button>}
      {hasIngredients && onStock && <div style={{ fontSize: 13.5, color: ds.gray }}>Need more ingredients? <button type="button" style={link} onClick={onStock}>Add them in Stock</button></div>}
    </div>)
}

/* ------------------------------------------------------------------ the tab */
export default function PrepTab({ property, canManage, setErr, onGoStock, onOpenMenu }) {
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
  const [next, setNext] = useState(null)         // PREP-2: the item just added, so "what next" can be offered
  const load = useCallback(() => {
    getPrepared(property.id).then(setItems).catch((e) => { setItems([]); setErr(hospError(e)) })
    if (canManage) getStockItems(property.id).then((r) => setOptions(r.filter((i) => i.kind === 'ingredient'))).catch(() => {})
  }, [property.id, canManage, setErr])
  useEffect(() => { load() }, [load])
  const done = (text, made) => { setWin(null); setErr(''); setMsg(text); setNext(made?.id || null); load() }
  const open = (type, item, batches) => { setMsg(''); setNext(null); setWin({ type, item, batches }) }
  const all = items || []
  const shown = prepShown(all, chip, q)
  const now = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE)))
  const part = shown.slice((now - 1) * PAGE, now * PAGE)
  const money = all.some((i) => 'cost_each' in i)
  const grid = `minmax(140px,1.4fr) 110px 100px 140px ${money ? '90px ' : ''}160px 270px`
  const chips = PREP_CHIPS.map(([id, label]) => [id, label, prepShown(all, id, '').length])

  const menu = (i) => [{ key: 'edit', label: 'Edit', icon: <Pencil size={15} />, run: () => open('edit', i) }]
  const makeBtn = (i, style) => <button type="button" style={{ ...outline, ...style }} onClick={() => open('make', i)}><CookingPot size={15} aria-hidden="true" />Make a batch</button>
  const throwBtn = (i, style) => (i.on_hand > 0 ? <button type="button" style={{ ...outline, color: '#B42318', ...style }} onClick={() => open('throw', i)}><Trash2 size={15} aria-hidden="true" />Throw away</button> : null)

  const head = (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', ...(view === 'log' && !phone ? { padding: '10px 12px', borderBottom: `1px solid ${ds.border}` } : {}) }}>
      <div role="group" aria-label="Show" style={{ display: 'flex', gap: 2, padding: 3, background: '#EEF0F4', borderRadius: 10, ...(phone ? { flex: '1 1 100%' } : {}) }}>
        {[['items', 'Prepared items'], ['log', 'History']].map(([k, t]) => (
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
      {next && items?.some((x) => x.id === next) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 14 }}>
          <span style={{ color: ds.gray }}>Next:</span>
          <button type="button" style={outline} onClick={() => open('make', items.find((x) => x.id === next))}><CookingPot size={15} aria-hidden="true" />Make a batch now</button>
          {onOpenMenu && <button type="button" style={outline} onClick={onOpenMenu}>Use it in a dish</button>}
        </div>)}
      {view === 'log' ? <History property={property} q={q} days={days} phone={phone} setErr={setErr} head={phone ? null : head} />
        : !items ? <div style={{ color: ds.gray }}><Loading list /></div> : (
          <>
            {view === 'items' && makeToday(all).length > 0 && <TodayCard items={makeToday(all)} phone={phone} onMake={(i) => open('make', i, i.make_today.batches)} />}
            {all.length === 0 && canManage ? <PathCard hasIngredients={options.length > 0} count={options.length} phone={phone} onStock={onGoStock} onNew={() => open('new')} /> : null}
            {all.length > 0 && <QuietTabs label="Filter" items={chips} value={chip} onChange={(v) => { setChip(v); setPage(1); setMsg('') }} phone={phone} />}
            {(all.length > 0 || !canManage) && <ListFrame height={phone ? null : 'max(420px, calc(100dvh - 270px))'}>
              {!phone && <div style={headRow(grid)}><span>Item</span><span>In the kitchen</span><span>Aim for</span><span>Used in</span>{money && <span>Cost each</span>}<span>Keeps</span><span /></div>}
              <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
                {shown.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{all.length === 0
                  ? (canManage ? 'Nothing here yet. Add a base or a cooked batch your kitchen prepares ahead.' : 'Nothing here yet. A manager sets up the bases and batches.')
                  : 'Nothing matches that.'}</p>}
                {part.map((i) => (phone ? (
                  <div key={i.id} style={{ display: 'grid', gap: 6, padding: '10px 12px', borderBottom: `1px solid ${ds.border}` }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ fontSize: 15, flex: 1, minWidth: 0 }}>{i.name}</b>{keeps(i)}</div>
                    <div style={{ fontSize: 13.5, color: ds.gray }}>{i.on_hand_label}{i.keep_ready_label ? ` · aim for ${i.keep_ready_label}` : ''}{money ? ` · ${costText(i)}` : ''} · <span style={{ color: ds.teal, fontWeight: 700 }}>{usedText(i)}</span></div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{makeBtn(i, { minHeight: 44 })}{throwBtn(i, { minHeight: 44 })}<span style={{ flex: 1 }} />
                      {canManage && <RowMenu label={`More for ${i.name}`} items={menu(i)} buttonStyle={dots} />}</div>
                  </div>
                ) : (
                  <div key={i.id} style={bodyRow(grid, 60)}>
                    <span style={{ minWidth: 0 }}><span style={{ ...clip, display: 'block', fontWeight: 700 }}>{i.name}</span><span style={{ ...clip, display: 'block', fontSize: 12, color: ds.gray }}>{kindLine(i)}</span></span>
                    <strong>{i.on_hand_label}</strong>
                    <span>{i.keep_ready_label || '—'}</span>
                    <span style={{ color: (i.used_in || []).length ? ds.teal : ds.gray, fontWeight: (i.used_in || []).length ? 700 : 400, fontSize: 13.5 }}>{(i.used_in || []).length ? usedText(i).replace('Used in ', '') : 'Not used yet'}</span>
                    {money && <span>{costText(i)}</span>}
                    <span>{keeps(i)}</span>
                    <span style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, alignItems: 'center' }}>{makeBtn(i)}{throwBtn(i)}{canManage && <RowMenu label={`More for ${i.name}`} items={menu(i)} buttonStyle={dots} />}</span>
                  </div>)))}
              </div>
              <Pager page={now} size={PAGE} total={shown.length} noun={shown.length === 1 ? 'item' : 'items'} onPage={setPage} numbers={!phone} />
            </ListFrame>}
          </>)}
      {win?.type === 'make' && <MakePanel property={property} item={win.item} money={money} phone={phone} startBatches={win.batches} onStock={onGoStock} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'throw' && <ThrowPanel property={property} item={win.item} phone={phone} onClose={() => setWin(null)} onDone={done} />}
      {(win?.type === 'new' || win?.type === 'edit') && <ItemPanel property={property} item={win.item || null} options={options} phone={phone} canArchive={canManage} onOpenMenu={onOpenMenu} onClose={() => setWin(null)} onDone={done} />}
    </div>
  )
}
