/**
 * frontend/src/modules/hospitality/StoreRequests.jsx
 * STOREREQ-1 - the kitchen and the bar ask the storekeeper for stock.
 *   AskDialog       ask for items (kitchen: ingredients, bar: drinks)
 *   MyRequests      what I asked for and what the store answered
 *   StoreRequestsTab  the storekeeper's list: give all, give part, or decline with a reason
 *   StoreReport     what was asked, given and declined (with Excel)
 * Phone: cards and a bottom sheet. Laptop: tables and a side panel. Nobody approves; what is given is counted on arrival.
 */
import Loading from '../../components/Loading'
import SearchPick from '../../components/SearchPick'
import { useCallback, useEffect, useRef, useState } from 'react'
import { X, Download, Search, Printer } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { lab, inp, btnP, btnG, disabled, errBox, card } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { pill } from './tabPill'
import { num } from './stockUnits'
import { paperWidth, printSlipHtml } from '../invoices/printSlip'
import { requestSlip } from './slipLogic'
import { STATUS, chipOf, unitsFor, natural, answerText, byRequest, giveMost, when } from './storeLogic'
import { getSalesPoints,
  getStoreStock, askStore, getStoreRequests, giveStoreLine, declineStoreLine, getStoreReport, getStoreReportFile, changeStoreLine, cancelStoreLine, hospError,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const small = { ...btnG, minHeight: 36, padding: '0 12px', fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 5 }
const PLACE = { kitchen: 'Kitchen', bar: 'Bar' }
// SHOP-2: the selling place is shown by its own name (for example "Sales stock") when the business has one.
const the = (name) => (name === 'Bar' || name === 'Kitchen' ? `the ${name.toLowerCase()}` : name)
function usePlaces(propertyId) {
  const [names, setNames] = useState(PLACE)
  useEffect(() => { getSalesPoints(propertyId).then((d) => setNames({ ...PLACE, ...(d?.places?.bar ? { bar: d.places.bar } : {}) })).catch(() => {}) }, [propertyId])
  return names
}
const REASONS = ['Out of stock', 'Not today', 'Ask the manager']

export function Chip({ status }) {
  const [text, bg, fg] = STATUS[status] || STATUS.waiting
  return <span style={{ background: bg, color: fg, fontSize: 12.5, fontWeight: 700, borderRadius: 999, padding: '2px 10px', whiteSpace: 'nowrap' }}>{text}</span>
}

function Fail({ text }) { return text ? <div style={errBox} role="alert">{text}</div> : null }

/* ------------------------------------------------------------------ ask */
export function AskDialog({ property, place: first, canBoth, preset, onClose, onDone }) {
  const places = usePlaces(property.id)
  const phone = useIsMobile()
  const [place, setPlace] = useState(first)
  const [items, setItems] = useState(null)
  const blank = (key, product) => ({ key, product_id: product?.product_id || '', qty: '', unit: product ? unitsFor(product)[0][0] : '' })
  const [rows, setRows] = useState([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const next = useRef(2)
  const kind = place === 'bar' ? 'drink' : 'ingredient'
  useEffect(() => {
    getStoreStock(property.id).then((all) => {
      setItems(all)
      const hit = preset ? all.find((i) => i.product_id === preset) : null
      setRows([blank(1, hit)])
    }).catch((e) => setFail(hospError(e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [property.id])
  const choices = (items || []).filter((i) => !i.coin && (i.kind === kind || (kind === 'drink' && i.kind === 'shop')))   // SHOP-1; COINS-1: coins are asked for on the sale screen
  const find = (id) => items?.find((i) => i.product_id === id)
  const change = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const pick = (key, id) => { const it = find(id); change(key, { product_id: id, unit: it ? unitsFor(it)[0][0] : '' }) }
  const switchPlace = (p) => { setPlace(p); setRows([blank(next.current++)]) }
  const lines = rows.filter((r) => r.product_id && Number(r.qty) > 0).map((r) => ({ product_id: r.product_id, quantity: r.qty, unit: r.unit }))
  const send = async () => {
    setBusy(true); setFail('')
    try { await askStore(property.id, { place, ...(note.trim() ? { note: note.trim() } : {}), lines }); onDone('Sent to the store. You will be told when they answer.') } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title="Ask the store" onClose={onClose} phone={phone} width={560}>
      <Fail text={fail} />
      {canBoth && <div role="tablist" style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
        {['kitchen', 'bar'].map((p) => <button key={p} type="button" role="tab" aria-selected={place === p} style={pill(place === p)} onClick={() => switchPlace(p)}>{places[p]}</button>)}</div>}
      {!items && !fail ? <div style={{ color: ds.gray }}><Loading list /></div> : (
        <div style={{ display: 'grid', gap: 10 }}>
          {rows.map((r, n) => {
            const it = find(r.product_id)
            return (
              <div key={r.key} style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 10, display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <SearchPick ariaLabel={`Item ${n + 1}`} style={{ ...inp, ...tap }} wrapStyle={{ flex: 1 }} value={r.product_id} onChange={(v) => pick(r.key, v)}
                    placeholder="Type an item name" options={choices.map((i) => ({ value: i.product_id, label: i.label }))} />
                  {rows.length > 1 && <button type="button" aria-label={`Remove item ${n + 1}`} style={{ ...btnG, minWidth: 44, minHeight: 44, padding: 0 }} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><X size={16} /></button>}
                </div>
                {it && <>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input aria-label={`How many of item ${n + 1}`} inputMode="decimal" placeholder="How many" style={{ ...inp, ...tap, width: 120, boxSizing: 'border-box' }} value={r.qty} onChange={(e) => change(r.key, { qty: num(e.target.value, true) })} />
                    <select aria-label={`Unit for item ${n + 1}`} style={{ ...inp, ...tap, width: 130 }} value={r.unit} onChange={(e) => change(r.key, { unit: e.target.value })}>
                      {unitsFor(it).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  </div>
                  <div style={{ fontSize: 13, color: ds.gray }}>{places[place]} has {it.on_hand_label ?? 0}{it.unit === 'pcs' ? ' pcs' : ''}{it.store_label ? ` · Main store has ${it.store_label}` : ''}</div>
                </>}
              </div>)
          })}
          <button type="button" style={{ border: 0, background: 'none', color: ds.teal, fontWeight: 800, fontSize: 14, cursor: 'pointer', textAlign: 'left', minHeight: 40, fontFamily: ds.fontDm }} onClick={() => setRows((rs) => [...rs, blank(next.current++)])}>+ Add another item</button>
          <div><label style={lab} htmlFor="ask-note">Note (optional)</label>
            <input id="ask-note" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} maxLength={300} placeholder="e.g. For Saturday wedding, 120 guests" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || lines.length === 0)} disabled={busy || lines.length === 0} onClick={send}>Send to the store</button></div>
        </div>)}
    </Dialog>)
}

/* ------------------------------------------------------------------ mine */
function Lines({ lines, phone, showAnswer = true, act }) {
  if (phone) {
    return lines.map((l) => (
      <div key={l.line_id} style={{ padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b style={{ color: ds.dark }}>{l.label}</b><Chip status={chipOf(l)} /></div>
        <div style={{ color: ds.gray, fontSize: 13.5 }}>Asked {l.asked_label}{showAnswer ? ` · ${answerText(l)}` : ''}</div>
        {act && l.status === 'waiting' && <div style={{ marginTop: 8 }}>{act(l)}</div>}
      </div>))
  }
  return null
}

/** STORE-EDIT-1: change the quantity of an item the store has not answered, or cancel it. */
function EditLine({ property, line, onDone }) {
  const [mode, setMode] = useState('')                // '' | change | cancel
  const [qty, setQty] = useState('')
  const [unit, setUnit] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const open = () => { const [q, u] = natural(line.asked, line.unit); setQty(String(q)); setUnit(u); setFail(''); setMode('change') }
  const run = async (fn) => {
    setBusy(true); setFail('')
    try { await fn(); setMode('') } catch (e) { setFail(hospError(e)) }
    setBusy(false); onDone()                          // also after a refusal: the store may have answered meanwhile
  }
  const row = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }
  return (
    <span style={{ display: 'grid', gap: 6 }}>
      {mode === '' && <span style={row}>
        {!line.coins && <button type="button" style={small} onClick={open}>Change quantity</button>}
        <button type="button" style={{ ...small, color: '#9B1C1C' }} onClick={() => { setFail(''); setMode('cancel') }}>Cancel item</button></span>}
      {mode === 'change' && <span style={row}>
        <input aria-label={`How many ${line.label}`} inputMode="decimal" autoFocus style={{ ...inp, width: 90, minHeight: 36, boxSizing: 'border-box' }} value={qty} onChange={(e) => setQty(num(e.target.value, true))} />
        <select aria-label="Unit" style={{ ...inp, width: 90, minHeight: 36 }} value={unit} onChange={(e) => setUnit(e.target.value)}>{unitsFor(line).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <button type="button" style={disabled({ ...btnP, minHeight: 36 }, busy || !(Number(qty) > 0))} disabled={busy || !(Number(qty) > 0)} onClick={() => run(() => changeStoreLine(property.id, line.line_id, { quantity: qty, unit }))}>Save</button>
        <button type="button" style={small} onClick={() => setMode('')}>Back</button></span>}
      {mode === 'cancel' && <span style={row}>
        <button type="button" style={disabled({ ...small, color: '#9B1C1C' }, busy)} disabled={busy} onClick={() => run(() => cancelStoreLine(property.id, line.line_id))}>Yes, cancel {line.label}</button>
        <button type="button" style={small} onClick={() => setMode('')}>Keep it</button></span>}
      {fail && <span role="alert" style={{ color: '#9B1C1C', fontSize: 13 }}>{fail}</span>}
    </span>)
}

export function MyRequests({ property, setErr, reload = 0 }) {
  const places = usePlaces(property.id)
  const phone = useIsMobile()
  const [d, setD] = useState(null)
  const [done, setDone] = useState(0)                 // STORE-EDIT-1: a change or cancel reads the list again
  useEffect(() => { getStoreRequests(property.id, 'mine').then(setD).catch((e) => setErr(hospError(e))) }, [property.id, reload, done, setErr])
  const act = (l) => <EditLine key={l.line_id} property={property} line={l} onDone={() => setDone((n) => n + 1)} />
  if (!d) return <div style={{ color: ds.gray }}><Loading list /></div>
  if (d.items.length === 0) return <div style={{ ...card, color: ds.gray }}>You have not asked the store for anything yet.</div>
  if (phone) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        {byRequest(d.items).map((r) => (
          <div key={r.id} style={{ ...card, padding: 12 }}>
            <div style={{ fontSize: 13, color: ds.gray, marginBottom: 2 }}>{places[r.place]} · {when(r.asked_at)}{r.note ? ` · ${r.note}` : ''}</div>
            <Lines lines={r.lines} phone act={act} />
          </div>))}
      </div>)
  }
  const grid = 'minmax(140px,1.2fr) 90px minmax(200px,2fr) 110px 130px'
  return (
    <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'grid', gridTemplateColumns: grid, gap: 12, padding: '10px 16px', background: '#F6F7FA', color: ds.gray, fontSize: 12.5, fontWeight: 700 }}><span>Item</span><span>Asked</span><span>Answer</span><span>Status</span><span>When</span></div>
      {d.items.map((l) => (
        <div key={l.line_id} style={{ display: 'grid', gridTemplateColumns: grid, gap: 12, padding: '11px 16px', borderTop: `1px solid ${ds.border}`, alignItems: 'center', fontSize: 14.5 }}>
          <b>{l.label}</b><span>{l.asked_label}</span><span style={{ color: ds.gray }}>{l.status === 'waiting' ? act(l) : answerText(l)}</span><span><Chip status={chipOf(l)} /></span><span style={{ color: ds.gray }}>{when(l.asked_at)}</span>
        </div>))}
    </div>)
}

/* ------------------------------------------------------------------ storekeeper */
function GivePanel({ property, line, phone, onClose, onDone }) {
  const places = usePlaces(property.id)
  const coins = line.coins                                    // COINS-1: used coins come in before new ones go out
  const [used, setUsed] = useState(coins ? String(coins.used_sent) : '')
  const [usedWhy, setUsedWhy] = useState('')
  const [q, u] = natural(giveMost(coins && line.main_has !== null ? { ...line, main_has: line.main_has + coins.used_sent } : line), line.unit)
  const [qty, setQty] = useState(q)
  const [unit, setUnit] = useState(u)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const units = unitsFor(line)
  const go = async (fn, text) => { setBusy(true); setFail(''); try { await fn(); onDone(text) } catch (e) { setFail(hospError(e)); setBusy(false) } }
  const usedShort = !!coins && Number(used || 0) < coins.used_sent
  const canGive = Number(qty) > 0 && (coins ? (!coins.used_sent || used !== '') && (!usedShort || usedWhy.trim() !== '') : line.main_has !== 0)
  const extra = coins ? { used_received: Number(used || 0), ...(usedShort ? { used_reason: usedWhy.trim() } : {}) } : {}
  const body = (
    <div style={{ display: 'grid', gap: 12 }}>
      <Fail text={fail} />
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1, background: '#F6F7FA', borderRadius: 10, padding: 10 }}><div style={{ color: ds.gray, fontSize: 12.5 }}>Asked</div><b>{line.asked_label}</b></div>
        <div style={{ flex: 1, background: '#F6F7FA', borderRadius: 10, padding: 10 }}><div style={{ color: ds.gray, fontSize: 12.5 }}>Main store has</div><b style={{ color: line.main_has === 0 ? '#B42318' : ds.dark }}>{line.main_has_label ?? 'Not set'}</b></div>
      </div>
      {line.note && <div style={{ fontSize: 13.5, color: ds.gray }}>Note: {line.note}</div>}
      {coins && (coins.used_sent > 0 || coins.expected > 0) && <div style={{ display: 'grid', gap: 8, border: `1px solid ${ds.border}`, borderRadius: 10, padding: 10 }}>
        <div style={{ fontSize: 13.5, color: ds.gray }}>Used coins sent back: <b style={{ color: ds.dark }}>{coins.used_sent}</b>{coins.reason ? ` · ${coins.reason}` : ''}</div>
        <div><label style={lab} htmlFor="gv-used">Used coins you received and counted</label>
          <input id="gv-used" inputMode="numeric" style={{ ...inp, ...tap, width: 130, boxSizing: 'border-box' }} value={used} onChange={(e) => setUsed(num(e.target.value, false))} /></div>
        {usedShort && <div><label style={lab} htmlFor="gv-why">Why is it less than {coins.used_sent}?</label>
          <input id="gv-why" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} maxLength={200} value={usedWhy} onChange={(e) => setUsedWhy(e.target.value)} /></div>}
      </div>}
      <div><label style={lab} htmlFor="gv-q">How much to give</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input id="gv-q" inputMode="decimal" style={{ ...inp, ...tap, width: 130, boxSizing: 'border-box' }} value={qty} onChange={(e) => setQty(num(e.target.value, true))} />
          <select aria-label="Unit" style={{ ...inp, ...tap, width: 130 }} value={unit} onChange={(e) => setUnit(e.target.value)}>{units.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div></div>
      <button type="button" style={disabled({ ...btnP, ...tap }, busy || !canGive)} disabled={busy || !canGive}
        onClick={() => go(() => giveStoreLine(property.id, line.line_id, { quantity: qty, unit, ...extra }), `Gave ${qty} ${unit === 'pack' ? 'pack' : unit} of ${line.label} to ${the(places[line.place])}.`)}>Give {qty || '…'} {unit} to {the(places[line.place])}</button>
      <div style={{ fontSize: 13, fontWeight: 700, color: ds.gray }}>Or decline, and say why</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{REASONS.map((r) => <button key={r} type="button" style={pill(reason === r)} onClick={() => setReason(r)}>{r}</button>)}</div>
      <input aria-label="Reason" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} maxLength={200} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button type="button" style={disabled({ ...btnG, ...tap }, busy || !reason.trim())} disabled={busy || !reason.trim()}
        onClick={() => go(() => declineStoreLine(property.id, line.line_id, reason.trim()), `Declined ${line.label}.`)}>Decline</button>
    </div>)
  if (phone) return <Dialog title={`${line.label} for ${the(places[line.place])}`} subtitle={`${line.asked_by || 'Someone'} · ${when(line.asked_at)}`} onClose={onClose} phone width={460}>{body}</Dialog>
  return (
    <div style={{ ...card, padding: 18, width: 360, flex: 'none', position: 'sticky', top: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: 12 }}>
        <div><div style={{ fontSize: 18, fontWeight: 800, color: ds.dark }}>{line.label} for {the(places[line.place])}</div><div style={{ color: ds.gray, fontSize: 13 }}>{line.asked_by || 'Someone'} · {when(line.asked_at)}</div></div>
        <button type="button" aria-label="Close" style={{ ...btnG, minWidth: 36, minHeight: 36, padding: 0 }} onClick={onClose}><X size={16} /></button></div>
      {body}
    </div>)
}

export function StoreRequestsTab({ property, setErr, onCount }) {
  const places = usePlaces(property.id)
  const phone = useIsMobile()
  const [scope, setScope] = useState('open')
  const [d, setD] = useState(null)
  const [pick, setPick] = useState(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(() => getStoreRequests(property.id, scope).then((x) => { setD(x); onCount?.(x.waiting) }).catch((e) => setErr(hospError(e))), [property.id, scope, setErr, onCount])
  useEffect(() => { setD(null); load() }, [load])
  useEffect(() => { const t = setInterval(load, 20000); return () => clearInterval(t) }, [load])
  const done = (text) => { setPick(null); setErr(''); setMsg(text); load() }
  const quick = async (l) => {
    setBusy(l.line_id); setErr('')
    try { await giveStoreLine(property.id, l.line_id, {}); done(`Gave ${l.asked_label} of ${l.label} to ${the(places[l.place])}.`) } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  const list = (d?.items || []).filter((l) => scope === 'all' || l.status === 'waiting')
  const live = pick && list.find((l) => l.line_id === pick)
  const enough = (l) => !l.coins && l.main_has !== null && l.main_has >= l.asked     // coins need counting, so no one-tap give
  const grid = 'minmax(130px,1.6fr) 100px 140px 170px'
  const groups = byRequest(list)                                     // PRINT-STOCK-1: one block per request, each can be printed
  const waitingLines = list.filter((l) => l.status === 'waiting')
  const print = (lines) => printSlipHtml(requestSlip({ paper: paperWidth(), hotel: property.name, lines, placeName: (p) => places[p] }))
  const groupHead = (g) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px', background: '#F6F7FA', borderTop: `1px solid ${ds.border}` }}>
      <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, color: ds.dark }}><b>{places[g.place]} · {g.asked_by || 'Someone'}</b> · {when(g.asked_at)}{g.note ? ` · ${g.note}` : ''}</span>
      <button type="button" aria-label={`Print the request from ${g.asked_by || 'someone'}`} title="Print this request" style={{ ...btnG, width: 40, height: 40, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }} onClick={() => print(g.lines)}><Printer size={17} aria-hidden="true" /></button>
    </div>)
  const act = (l) => (l.status !== 'waiting' ? <Chip status={l.status} /> : (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      {enough(l) && <button type="button" style={disabled({ ...btnP, minHeight: 36, padding: '0 14px', fontSize: 13.5 }, busy === l.line_id)} disabled={busy === l.line_id} onClick={(e) => { e.stopPropagation(); quick(l) }}>Give</button>}
      <button type="button" style={small} onClick={(e) => { e.stopPropagation(); setPick(l.line_id) }}>{enough(l) ? 'Other' : 'Answer'}</button></span>))
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <div role="tablist" style={{ display: 'flex', gap: 6 }}>
        {[['open', `Open${d?.waiting ? ` (${d.waiting})` : ''}`], ['all', 'Recent']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={scope === k} style={pill(scope === k)} onClick={() => { setScope(k); setPick(null); setMsg('') }}>{l}</button>)}</div>
        {waitingLines.length > 0 && <button type="button" style={{ ...btnP, ...tap, marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 7 }} onClick={() => print(waitingLines)}><Printer size={16} aria-hidden="true" />Print list ({waitingLines.length})</button>}
      </div>
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      {!d ? <div style={{ color: ds.gray }}><Loading list /></div> : (
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {list.length === 0 && <div style={{ ...card, color: ds.gray }}>{scope === 'open' ? 'Nothing is waiting. Requests from the kitchen and the selling places show here.' : 'Nothing in the last two weeks.'}</div>}
            {phone ? (
              <div style={{ display: 'grid', gap: 10 }}>
                {groups.map((g) => (
                  <div key={g.id} style={{ display: 'grid', gap: 8 }}>
                    <div style={{ ...card, padding: 0, overflow: 'hidden' }}>{groupHead(g)}</div>
                {g.lines.map((l) => (
                  <div key={l.line_id} style={{ ...card, padding: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b style={{ color: ds.dark, fontSize: 16 }}>{l.label}</b>{l.status !== 'waiting' && <Chip status={l.status} />}</div>
                    <div style={{ color: ds.gray, fontSize: 13.5, margin: '2px 0 8px' }}>Asked {l.asked_label}{l.main_has_label ? ` · Store has ` : ''}{l.main_has_label ? <span style={{ color: l.main_has < l.asked ? '#B42318' : ds.gray, fontWeight: 700 }}>{l.main_has_label}</span> : ''}{l.status !== 'waiting' ? ` · ${answerText(l)}` : ''}</div>
                    {l.status === 'waiting' && <div style={{ display: 'flex', gap: 8 }}>{enough(l) && <button type="button" style={{ ...btnP, ...tap, flex: 1 }} disabled={busy === l.line_id} onClick={() => quick(l)}>Give {l.asked_label}</button>}<button type="button" style={{ ...btnG, ...tap, flex: 1 }} onClick={() => setPick(l.line_id)}>{enough(l) ? 'Give less or decline' : 'Answer'}</button></div>}
                  </div>))}
                  </div>))}
              </div>
            ) : list.length > 0 && (
              <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
                <div style={{ display: 'grid', gridTemplateColumns: grid, gap: 12, padding: '10px 16px', background: '#F6F7FA', color: ds.gray, fontSize: 12.5, fontWeight: 700 }}><span>Item</span><span>Asked</span><span>Main store has</span><span /></div>
                {groups.map((g) => (
                  <div key={g.id}>
                    {groupHead(g)}
                {g.lines.map((l) => (
                  <div key={l.line_id} role="button" tabIndex={0} onClick={() => l.status === 'waiting' && setPick(l.line_id)} onKeyDown={(e) => { if (e.key === 'Enter' && l.status === 'waiting') setPick(l.line_id) }}
                    style={{ display: 'grid', gridTemplateColumns: grid, gap: 12, padding: '10px 16px', borderTop: `1px solid ${ds.border}`, alignItems: 'center', fontSize: 14.5, cursor: l.status === 'waiting' ? 'pointer' : 'default', background: pick === l.line_id ? '#F6F9FF' : '#fff' }}>
                    <b>{l.label}</b><span>{l.asked_label}</span>
                    <span style={{ color: l.main_has !== null && l.main_has < l.asked ? '#B42318' : ds.dark, fontWeight: l.main_has !== null && l.main_has < l.asked ? 700 : 400 }}>{l.main_has_label ?? '—'}</span>
                    <span style={{ display: 'flex', justifyContent: 'flex-end' }}>{act(l)}</span>
                  </div>))}
                  </div>))}
              </div>)}
          </div>
          {!phone && live && live.status === 'waiting' && <GivePanel key={live.line_id} property={property} line={live} phone={false} onClose={() => setPick(null)} onDone={done} />}
        </div>)}
      {phone && live && live.status === 'waiting' && <GivePanel key={live.line_id} property={property} line={live} phone onClose={() => setPick(null)} onDone={done} />}
    </div>)
}

/* ------------------------------------------------------------------ report */
export function StoreReport({ property, setErr }) {
  const places = usePlaces(property.id)
  const phone = useIsMobile()
  const [days, setDays] = useState(7)
  const [d, setD] = useState(null)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  useEffect(() => { setD(null); getStoreReport(property.id, days).then(setD).catch((e) => setErr(hospError(e))) }, [property.id, days, setErr])
  const download = async () => {
    setBusy(true)
    try {
      const blob = await getStoreReportFile(property.id, days)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = 'store-to-kitchen.xlsx'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const rows = (d?.items || []).filter((l) => !q.trim() || `${l.label} ${l.asked_by || ''} ${l.answered_by || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const t = d?.totals
  const grid = 'minmax(130px,1.2fr) 90px 90px 110px 110px 120px 110px'
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div role="tablist" style={{ display: 'flex', gap: 6 }}>{[[1, 'Today'], [7, 'Week'], [30, 'Month']].map(([n, l]) => <button key={n} type="button" role="tab" aria-selected={days === n} style={pill(days === n)} onClick={() => setDays(n)}>{l}</button>)}</div>
        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
          <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input aria-label="Find an item or a person" placeholder="Find an item or a person" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 38, boxSizing: 'border-box', paddingLeft: 36 }} /></div>
        <button type="button" style={disabled({ ...small, minHeight: 40 }, busy || !d)} disabled={busy || !d} onClick={download}><Download size={15} aria-hidden="true" />Download as Excel</button>
      </div>
      {!d ? <div style={{ color: ds.gray }}><Loading list /></div> : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${phone ? 2 : 4}, 1fr)`, gap: 10 }}>
            {[['Asked', t.asked], ['Given', t.given], ['Declined', t.declined], ['Waiting', t.waiting]].map(([l, n]) => (
              <div key={l} style={{ ...card, padding: 12, textAlign: 'center' }}><div style={{ fontSize: 24, fontWeight: 800, color: l === 'Declined' && n ? '#B42318' : ds.dark }}>{n}</div><div style={{ color: ds.gray, fontSize: 13 }}>{l}</div></div>))}
          </div>
          {rows.length === 0 ? <div style={{ ...card, color: ds.gray }}>Nothing was asked in this time.</div> : phone ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {rows.map((l) => (
                <div key={l.line_id} style={{ ...card, padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{l.label}</b><Chip status={l.status} /></div>
                  <div style={{ color: ds.gray, fontSize: 13.5 }}>Asked {l.asked_label} · Given {l.given_label}<br />{places[l.place]} · {l.asked_by || '—'} · {when(l.asked_at)}{l.status !== 'waiting' ? ` · ${answerText(l)}` : ''}</div>
                </div>))}
            </div>
          ) : (
            <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
              <div style={{ display: 'grid', gridTemplateColumns: grid, gap: 12, padding: '10px 16px', background: '#F6F7FA', color: ds.gray, fontSize: 12.5, fontWeight: 700 }}><span>Item</span><span>Asked</span><span>Given</span><span>Asked by</span><span>Given by</span><span>Status</span><span>When</span></div>
              {rows.map((l) => (
                <div key={l.line_id} style={{ display: 'grid', gridTemplateColumns: grid, gap: 12, padding: '10px 16px', borderTop: `1px solid ${ds.border}`, alignItems: 'center', fontSize: 14.5 }}>
                  <b>{l.label}</b><span>{l.asked_label}</span><span>{l.given_label}</span><span style={{ color: ds.gray }}>{l.asked_by || '—'}</span><span style={{ color: ds.gray }}>{l.answered_by || (l.status === 'waiting' ? '' : '—')}</span><span><Chip status={l.status} /></span><span style={{ color: ds.gray }}>{when(l.asked_at)}</span>
                </div>))}
            </div>)}
        </>)}
    </div>)
}


/** The kitchen's (or bar's) own tab: ask the store, and see the answers. */
export function AskedTab({ property, setErr, place, canBoth }) {
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const [n, setN] = useState(0)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button type="button" style={{ ...btnP, ...tap, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setMsg(''); setOpen(true) }}>Ask the store</button></div>
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      <MyRequests property={property} setErr={setErr} reload={n} />
      {open && <AskDialog property={property} place={place} canBoth={canBoth} onClose={() => setOpen(false)} onDone={(t) => { setOpen(false); setErr(''); setMsg(t); setN((x) => x + 1) }} />}
    </div>)
}
