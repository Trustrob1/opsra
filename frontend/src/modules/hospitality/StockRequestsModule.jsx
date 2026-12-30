/**
 * frontend/src/modules/hospitality/StockRequestsModule.jsx
 * STORE-RECEIVE-1: one menu entry for stock requests. Front desk and kitchen count and receive what was sent, ask for
 * more and see the moves at their own place. The storekeeper answers requests. Owners see every move.
 */
import { useCallback, useEffect, useState } from 'react'
import { Download, Minus, Plus, Printer } from 'lucide-react'
import Loading from '../../components/Loading'
import NavCount from '../../components/NavCount'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { useBranch, useBranchStore } from './branchStore'
import useStockWaiting from './useStockWaiting'
import { card, inp, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { pill } from './tabPill'
import { num } from './stockUnits'
import { byRequest, countRows, moveStatus, natural, when } from './storeLogic'
import { byMove, moveSlip, receivedSlip, sentSlip } from './slipLogic'
import { paperWidth, printSlipHtml } from '../invoices/printSlip'
import { AskedTab, StoreRequestsTab } from './StoreRequests'
import { AcceptDialog, IncomingMoves, useRepMoves } from './RepMove'     // REP-MOVE-1
import { getOverview, getProperties, getStoreDeliveries, receiveStore, settleShort, getStoreMovement, getStoreMovementFile, getShiftCounts, hospError } from '../../services/hospitality.service'
import StockSheet from './StockSheet'
import ShiftCounts from './ShiftCounts'

const tap = { minHeight: 44 }
const gray = { color: ds.gray, fontSize: 13.5 }
const printBtn = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, flex: 'none' }
const srOnly = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }

/* ------------------------------------------------------------------ count and receive */
function CountView({ property, delivery, onBack, onDone }) {
  const [got, setGot] = useState(() => Object.fromEntries(delivery.lines.map((l) => [l.line_id, natural(l.sent, l.unit)[0]])))
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const { rows, short, ready, over } = countRows(delivery.lines, got, why)
  const set = (id, v) => setGot((g) => ({ ...g, [id]: v }))
  const step = (r, d) => set(r.line_id, String(Math.max(0, Math.min(Number(r.full), (Number(got[r.line_id]) || 0) + d))))
  const send = async () => {
    setBusy(true); setFail('')
    try {
      await receiveStore(property.id, rows.map((r) => ({ line_id: r.line_id, quantity: got[r.line_id], unit: r.shownUnit, ...(r.short ? { reason: why.trim() } : {}) })))
      const slip = receivedSlip({ paper: paperWidth(), hotel: property.name, delivery, rows, got, why })     // PRINT-STOCK-1
      onDone(short ? 'Received. The owner and manager have been told what was short.' : 'Received. It is now in your stock.', slip)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <div style={{ display: 'grid', gap: 10, maxWidth: 560 }}>
      <button type="button" style={{ ...btnG, ...tap, justifySelf: 'start' }} onClick={onBack}>← Back</button>
      <div><h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>Count and receive</h2><div style={gray}>Enter what actually arrived.</div></div>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {rows.map((r) => (
        <div key={r.line_id} style={{ ...card, padding: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', color: ds.dark }}>{r.label}</b><span style={gray}>Sent {r.sent_label}</span>
            {r.short && <span style={{ display: 'block', color: '#9B1C1C', fontSize: 13, fontWeight: 700 }}>Short</span>}
            {r.over && <span style={{ display: 'block', color: '#9B1C1C', fontSize: 13, fontWeight: 700 }}>More than was sent</span>}</span>
          {r.unit === 'pcs' && <button type="button" aria-label={`One less ${r.label}`} style={{ ...btnG, width: 44, height: 44, padding: 0 }} onClick={() => step(r, -1)}><Minus size={18} /></button>}
          <input aria-label={`${r.label} received`} inputMode="decimal" value={got[r.line_id]} onChange={(e) => set(r.line_id, num(e.target.value, true))}
            style={{ ...inp, ...tap, width: 76, textAlign: 'center', fontSize: 18, fontWeight: 800, boxSizing: 'border-box' }} />
          {r.unit === 'pcs' ? <button type="button" aria-label={`One more ${r.label}`} style={{ ...btnG, width: 44, height: 44, padding: 0 }} onClick={() => step(r, 1)}><Plus size={18} /></button> : <span style={gray}>{r.shownUnit}</span>}
        </div>))}
      {short && (
        <div style={{ display: 'grid', gap: 6 }}>
          <label htmlFor="why-short" style={{ fontSize: 13, fontWeight: 700, color: ds.dark }}>Why is it short?</label>
          <input id="why-short" style={{ ...inp, ...tap }} maxLength={200} placeholder="e.g. one bottle broken" value={why} onChange={(e) => setWhy(e.target.value)} />
          <div style={gray}>The owner and manager are told about the difference.</div>
        </div>)}
      <button type="button" style={disabled({ ...btnP, minHeight: 50, fontSize: 16 }, busy || !ready || over)} disabled={busy || !ready || over} onClick={send}>Receive</button>
    </div>)
}

// SHORT-LEFT-1: counted short, so the rest is still on the way until someone says where it is
function ShortLeft({ property, rows, canBack, onDone, setErr }) {
  const [busy, setBusy] = useState('')
  const act = async (r, action) => {
    const q = action === 'back' ? `Send ${r.left_label} of ${r.label} back to the main store?` : `Has ${r.left_label} of ${r.label} arrived? It will be added to your stock.`
    if (!window.confirm(q)) return
    setBusy(r.line_id)
    try {
      await settleShort(property.id, r.line_id, action)
      onDone(action === 'back' ? 'Sent back to the main store.' : 'Received. It is now in your stock.')
    } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  return (
    <div style={{ display: 'grid', gap: 10, maxWidth: 560, marginBottom: 10 }}>
      {rows.map((r) => (
        <div key={r.line_id} style={{ ...card, padding: 14, display: 'grid', gap: 8 }}>
          <b style={{ color: '#9B1C1C' }}>{r.label}: {r.left_label} still not received</b>
          <div style={{ fontSize: 14, color: ds.gray }}>Sent {r.sent_label} · {r.received_label} received{r.counted_by ? ` by ${r.counted_by}` : ''} · {when(r.sent_at)}
            {r.reason && <><br />Reason given: {r.reason}</>}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled({ ...btnP, minHeight: 46, flex: 1 }, !!busy)} disabled={!!busy} onClick={() => act(r, 'arrived')}>It has arrived</button>
            {canBack && <button type="button" style={disabled({ ...btnG, minHeight: 46 }, !!busy)} disabled={!!busy} onClick={() => act(r, 'back')}>Send back to store</button>}
          </div>
        </div>))}
    </div>)
}

function ToReceive({ property, list, onPick }) {
  if (!list) return <div style={{ color: ds.gray }}><Loading list /></div>
  if (list.length === 0) return <div style={{ ...card, color: ds.gray }}>Nothing is on the way. When the store sends something, count it here.</div>
  return (
    <div style={{ display: 'grid', gap: 10, maxWidth: 560 }}>
      {list.map((g) => (
        <div key={g.id} style={{ ...card, padding: 14, display: 'grid', gap: 8 }}>
          <b style={{ color: ds.dark }}>From the main store · {when(g.sent_at)}</b>
          <div style={{ fontSize: 14, color: ds.gray }}>{g.lines.map((l) => `${l.label} ${l.sent_label}`).join(' · ')}<br />
            {[g.asked_by && `Asked by ${g.asked_by}`, g.sent_by && `sent by ${g.sent_by}`].filter(Boolean).join(' · ')}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={{ ...btnP, minHeight: 46, flex: 1 }} onClick={() => onPick(g.id)}>Count and receive</button>
            <button type="button" style={{ ...btnG, minHeight: 46, ...printBtn }} onClick={() => printSlipHtml(sentSlip({ paper: paperWidth(), hotel: property.name, delivery: g }))}><Printer size={16} aria-hidden="true" />Print</button>
          </div>
        </div>))}
    </div>)
}

/* ------------------------------------------------------------------ movement */
function Status({ row }) {
  const [text, bg, fg] = moveStatus(row)
  return <span style={{ background: bg, color: fg, fontSize: 12.5, fontWeight: 700, borderRadius: 999, padding: '2px 10px' }}>{text}</span>
}

function Movement({ property, setErr }) {
  const phone = useIsMobile()
  const [days, setDays] = useState(1)
  const [loc, setLoc] = useState('')
  const [d, setD] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setD(null)
    getStoreMovement(property.id, days, loc).then(setD).catch((e) => setErr(hospError(e)))
  }, [property.id, days, loc, setErr])
  const download = async () => {
    setBusy(true)
    try {
      const url = URL.createObjectURL(await getStoreMovementFile(property.id, days, loc))
      const a = document.createElement('a'); a.href = url; a.download = 'stock-movement.xlsx'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const [places, setPlaces] = useState([])
  useEffect(() => { if (d && !loc) setPlaces(d.locations) }, [d, loc])
  const cols = phone ? 'minmax(0,1fr) 60px 66px 84px' : 'minmax(0,1fr) 110px 110px 120px'
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {[[1, 'Today'], [7, 'Week'], [30, 'Month']].map(([n, l]) => <button key={n} type="button" aria-pressed={days === n} style={pill(days === n)} onClick={() => setDays(n)}>{l}</button>)}
        {places.length > 1 && <select aria-label="Place" style={{ ...inp, minHeight: 40 }} value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="">All places</option>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <button type="button" style={disabled({ ...btnG, minHeight: 40, marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }, busy || !d)} disabled={busy || !d} onClick={download}><Download size={15} aria-hidden="true" />Excel</button>
      </div>
      {!d ? <div style={{ color: ds.gray }}><Loading list /></div> : d.items.length === 0 ? <div style={{ ...card, color: ds.gray }}>Nothing was moved in this time.</div> : byMove(d.items).map((m) => (
        <div key={m.key} style={{ ...card, padding: 0, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', background: '#F6F7FA' }}>
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', color: ds.dark, fontSize: 14 }}>{m.from} → {m.to} · {when(m.at)}</b>
              <span style={gray}>{[m.asked_by && `Asked by ${m.asked_by}`, m.sent_by && `sent by ${m.sent_by}`, m.counted_by && `counted by ${m.counted_by}`].filter(Boolean).join(' · ')}</span></span>
            <button type="button" style={{ ...btnG, minHeight: 40, ...printBtn }} onClick={() => printSlipHtml(moveSlip({ paper: paperWidth(), hotel: property.name, move: m }))}><Printer size={16} aria-hidden="true" />Print</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 8, padding: '6px 16px', borderTop: `1px solid ${ds.border}`, color: ds.gray, fontSize: 12, fontWeight: 700 }}><span>Item</span><span>Sent</span><span>Received</span><span>Status</span></div>
          {m.rows.map((r) => (
            <div key={r.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: 8, padding: '10px 16px', borderTop: `1px solid ${ds.border}`, alignItems: 'center', fontSize: 14 }}>
              <span style={{ minWidth: 0 }}><b>{r.item}</b>{r.reason ? <span style={{ ...gray, display: 'block' }}>“{r.reason}”</span> : null}</span>
              <span>{r.sent_label}</span><span>{r.received_label || '—'}</span><span><Status row={r} /></span>
            </div>))}
        </div>))}
    </div>)
}

/* ------------------------------------------------------------------ the screen */
export default function StockRequestsModule() {
  const phone = useIsMobile()
  const pad = { padding: phone ? 16 : 28, fontFamily: ds.fontDm }
  const [overview, setOverview] = useState(null)
  const [properties, setProperties] = useState([])
  const propertyId = useBranch(properties)
  const property = properties.find((p) => p.id === propertyId)
  const [tab, setTab] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [slip, setSlip] = useState('')          // PRINT-STOCK-1: the received slip, offered right after receiving
  const [list, setList] = useState(null)
  const [shortLeft, setShortLeft] = useState([])                                     // SHORT-LEFT-1
  const [counting, setCounting] = useState('')
  const has = (k) => useAuthStore.getState().hasPermission(k)
  const setBranch = useBranchStore((s) => s.setBranch)
  const stockWaiting = useStockWaiting(true).properties                              // NAV-BADGE-1
  const waiting = stockWaiting.find((o) => o.property_id === propertyId)?.waiting || 0    // shown on the Requests tab from the start
  const others = stockWaiting.filter((o) => o.property_id !== propertyId)
  const canManage = !!overview?.can_manage
  const canStock = canManage || has('storekeeper')
  const desk = has('front_desk') || has('pos_cashier')
  const canReceive = canManage || desk || has('kitchen')
  const canAsk = !canStock && (desk || has('kitchen'))
  const [repMoves, loadRepMoves] = useRepMoves(property?.id, canReceive)
  const [accepting, setAccepting] = useState(null)
  const toReceive = (list?.length || 0) + shortLeft.length + repMoves.incoming.length
  const [toAccept, setToAccept] = useState(0)                                         // SHIFT-COUNT-1: counts waiting for me
  const loadCounts = useCallback(() => {
    if (property?.id) getShiftCounts(property.id, 2).then((d) => setToAccept(d.counts.filter((c) => c.to_accept).length)).catch(() => {})
  }, [property?.id])
  useEffect(() => { loadCounts() }, [loadCounts])

  useEffect(() => { Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p) }).catch((e) => setErr(hospError(e))) }, [])
  const load = useCallback(() => {
    if (!property?.id || !canReceive) return
    getStoreDeliveries(property.id).then((d) => { setList(byDelivery(d.items)); setShortLeft(d.short || []) }).catch((e) => setErr(hospError(e)))
  }, [property?.id, canReceive])
  useEffect(() => { setList(null); setCounting(''); load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000); return () => clearInterval(t) }, [load])

  if (!overview) return <div style={{ ...pad, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : <Loading list />}</div>
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>

  const tabs = [
    ...(canStock ? [['store', 'Requests', waiting]] : []),
    ...(canReceive ? [['receive', `Receive stock${toReceive ? ` (${toReceive})` : ''}`]] : []),
    ...(canAsk ? [['asked', 'My requests']] : []),
    ['movement', canStock ? 'Movement history' : 'History'],
    ...(canStock || canReceive ? [['sheet', 'Daily stock sheet']] : []),                // STOCK-SHEET-1
    ...(canStock || canReceive ? [['shift', 'Shift counts', toAccept]] : []),          // SHIFT-COUNT-1
  ]
  const active = tabs.some(([k]) => k === tab) ? tab : tabs[0][0]           // answering comes first
  const delivery = list?.find((g) => g.id === counting)
  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 24, color: ds.dark }}>Stock requests</h1><span style={{ color: ds.gray, fontSize: 14 }}>{property.name}</span>
      </div>
      <div role="tablist" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {tabs.map(([k, l, n]) => <button key={k} type="button" role="tab" aria-selected={active === k} style={{ ...pill(active === k), display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={() => { setTab(k); setCounting(''); setMsg(''); setSlip(''); setErr('') }}>{l}<NavCount n={n} />{n ? <span style={srOnly}>{` ${n} waiting`}</span> : null}</button>)}</div>
      {err && <div style={{ ...errBox, marginBottom: 12 }} role="alert">{err}</div>}
      {msg && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', color: ds.tealDark, fontSize: 14, marginBottom: 12 }}>
          <span>{msg}</span>
          {slip && active === 'receive' && <button type="button" style={{ ...btnP, minHeight: 44, ...printBtn }} onClick={() => printSlipHtml(slip)}><Printer size={16} aria-hidden="true" />Print received slip</button>}
        </div>)}
      {active === 'store' && others.map((o) => (
        <div key={o.property_id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: '#FBE4E4', border: '1px solid #F2B8B8', color: '#8A1C1C', borderRadius: 12, padding: '10px 14px', fontSize: 14, fontWeight: 600, marginBottom: 12 }}>
          <span>{o.waiting === 1 ? '1 item' : `${o.waiting} items`} also waiting at {o.name}.</span>
          <button type="button" style={{ ...pill(false), marginLeft: 'auto' }} onClick={() => setBranch(o.property_id)}>Show them</button>
        </div>))}
      {active === 'store' && <StoreRequestsTab key={property.id} property={property} setErr={setErr} />}
      {active === 'receive' && (delivery
        ? <CountView key={delivery.id} property={property} delivery={delivery} onBack={() => setCounting('')} onDone={(t, s) => { setCounting(''); setMsg(t); setSlip(s); load() }} />
        : <>
          <IncomingMoves cards={repMoves.incoming} onPick={(c) => { setMsg(''); setSlip(''); setAccepting(c) }} />
          {shortLeft.length > 0 && <ShortLeft property={property} rows={shortLeft} canBack={canStock} setErr={setErr} onDone={(m) => { setMsg(m); load() }} />}
          {(list === null || list.length > 0 || (repMoves.incoming.length === 0 && shortLeft.length === 0)) && <ToReceive property={property} list={list} onPick={(id) => { setMsg(''); setSlip(''); setCounting(id) }} />}
        </>)}
      {accepting && <AcceptDialog property={property} move={accepting} onClose={() => { setAccepting(null); loadRepMoves() }} onDone={(t) => { setAccepting(null); setMsg(t); loadRepMoves() }} />}
      {active === 'asked' && <AskedTab key={property.id} property={property} setErr={setErr} place={has('kitchen') ? 'kitchen' : 'bar'} canBoth={has('kitchen') && desk} />}
      {active === 'movement' && <Movement key={property.id} property={property} setErr={setErr} />}
      {active === 'sheet' && <StockSheet key={property.id} property={property} />}
      {active === 'shift' && <ShiftCounts key={property.id} property={property} onChanged={loadCounts} />}
    </div>)
}

const byDelivery = (items) => byRequest(items).map((g) => ({ ...g, sent_at: g.lines[0].sent_at, sent_by: g.lines[0].sent_by }))
