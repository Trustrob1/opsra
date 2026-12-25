/**
 * frontend/src/modules/hospitality/StockRequestsModule.jsx
 * STORE-RECEIVE-1: one menu entry for stock requests. Front desk and kitchen count and receive what was sent, ask for
 * more and see the moves at their own place. The storekeeper answers requests. Owners see every move.
 */
import { useCallback, useEffect, useState } from 'react'
import { Download, Minus, Plus } from 'lucide-react'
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
import { AskedTab, StoreRequestsTab } from './StoreRequests'
import { getOverview, getProperties, getStoreDeliveries, receiveStore, getStoreMovement, getStoreMovementFile, hospError } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const gray = { color: ds.gray, fontSize: 13.5 }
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
      onDone(short ? 'Received. The owner and manager have been told what was short.' : 'Received. It is now in your stock.')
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
          <button type="button" style={{ ...btnP, minHeight: 46 }} onClick={() => onPick(g.id)}>Count and receive</button>
        </div>))}
    </div>)
}

/* ------------------------------------------------------------------ movement */
function Status({ row }) {
  const [text, bg, fg] = moveStatus(row)
  return <span style={{ background: bg, color: fg, fontSize: 12.5, fontWeight: 700, borderRadius: 999, padding: '2px 10px' }}>{text}</span>
}

const people = (r) => [r.asked_by && `${r.asked_by} asked`, r.sent_by && `${r.sent_by} sent`, r.counted_by && `${r.counted_by} counted`].filter(Boolean).join(' · ')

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
  const cols = '110px minmax(120px,1.2fr) minmax(170px,1.6fr) 80px 90px minmax(170px,1.6fr) 130px'
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {[[1, 'Today'], [7, 'Week'], [30, 'Month']].map(([n, l]) => <button key={n} type="button" aria-pressed={days === n} style={pill(days === n)} onClick={() => setDays(n)}>{l}</button>)}
        {places.length > 1 && <select aria-label="Place" style={{ ...inp, minHeight: 40 }} value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="">All places</option>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <button type="button" style={disabled({ ...btnG, minHeight: 40, marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }, busy || !d)} disabled={busy || !d} onClick={download}><Download size={15} aria-hidden="true" />Excel</button>
      </div>
      {!d ? <div style={{ color: ds.gray }}><Loading list /></div> : d.items.length === 0 ? <div style={{ ...card, color: ds.gray }}>Nothing was moved in this time.</div> : phone ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {d.items.map((r) => (
            <div key={r.id} style={{ ...card, padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b style={{ color: ds.dark }}>{r.item} · {r.sent_label}</b><Status row={r} /></div>
              <div style={gray}>{r.from} → {r.to} · {when(r.at)}{r.received_label && r.status === 'short' ? ` · received ${r.received_label}` : ''}{r.reason ? ` · ${r.reason}` : ''}<br />{people(r)}</div>
            </div>))}
        </div>
      ) : (
        <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
          <div style={{ minWidth: 900 }}>
            <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 12, padding: '10px 16px', background: '#F6F7FA', color: ds.gray, fontSize: 12.5, fontWeight: 700 }}><span>When</span><span>Item</span><span>From → To</span><span>Sent</span><span>Received</span><span>People</span><span>Status</span></div>
            {d.items.map((r) => (
              <div key={r.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: 12, padding: '11px 16px', borderTop: `1px solid ${ds.border}`, alignItems: 'center', fontSize: 14 }}>
                <span style={{ color: ds.gray }}>{when(r.at)}</span><b>{r.item}</b><span>{r.from} → {r.to}</span><span>{r.sent_label}</span><span>{r.received_label || '—'}</span>
                <span style={{ color: ds.gray }}>{people(r)}{r.reason ? ` · “${r.reason}”` : ''}</span><span><Status row={r} /></span>
              </div>))}
          </div>
        </div>)}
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
  const [list, setList] = useState(null)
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

  useEffect(() => { Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p) }).catch((e) => setErr(hospError(e))) }, [])
  const load = useCallback(() => {
    if (!property?.id || !canReceive) return
    getStoreDeliveries(property.id).then((d) => setList(byDelivery(d.items))).catch((e) => setErr(hospError(e)))
  }, [property?.id, canReceive])
  useEffect(() => { setList(null); setCounting(''); load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000); return () => clearInterval(t) }, [load])

  if (!overview) return <div style={{ ...pad, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : <Loading list />}</div>
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>

  const tabs = [
    ...(canStock ? [['store', 'Requests', waiting]] : []),
    ...(canReceive ? [['receive', `Receive stock${list?.length ? ` (${list.length})` : ''}`]] : []),
    ...(canAsk ? [['asked', 'My requests']] : []),
    ['movement', canStock ? 'Movement history' : 'History'],
  ]
  const active = tabs.some(([k]) => k === tab) ? tab : tabs[0][0]           // answering comes first
  const delivery = list?.find((g) => g.id === counting)
  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 24, color: ds.dark }}>Stock requests</h1><span style={{ color: ds.gray, fontSize: 14 }}>{property.name}</span>
      </div>
      <div role="tablist" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {tabs.map(([k, l, n]) => <button key={k} type="button" role="tab" aria-selected={active === k} style={{ ...pill(active === k), display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={() => { setTab(k); setCounting(''); setMsg(''); setErr('') }}>{l}<NavCount n={n} />{n ? <span style={srOnly}>{` ${n} waiting`}</span> : null}</button>)}</div>
      {err && <div style={{ ...errBox, marginBottom: 12 }} role="alert">{err}</div>}
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14, marginBottom: 12 }}>{msg}</div>}
      {active === 'store' && others.map((o) => (
        <div key={o.property_id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: '#FBE4E4', border: '1px solid #F2B8B8', color: '#8A1C1C', borderRadius: 12, padding: '10px 14px', fontSize: 14, fontWeight: 600, marginBottom: 12 }}>
          <span>{o.waiting === 1 ? '1 item' : `${o.waiting} items`} also waiting at {o.name}.</span>
          <button type="button" style={{ ...pill(false), marginLeft: 'auto' }} onClick={() => setBranch(o.property_id)}>Show them</button>
        </div>))}
      {active === 'store' && <StoreRequestsTab key={property.id} property={property} setErr={setErr} />}
      {active === 'receive' && (delivery
        ? <CountView key={delivery.id} property={property} delivery={delivery} onBack={() => setCounting('')} onDone={(t) => { setCounting(''); setMsg(t); load() }} />
        : <ToReceive property={property} list={list} onPick={(id) => { setMsg(''); setCounting(id) }} />)}
      {active === 'asked' && <AskedTab key={property.id} property={property} setErr={setErr} place={has('kitchen') ? 'kitchen' : 'bar'} canBoth={has('kitchen') && desk} />}
      {active === 'movement' && <Movement key={property.id} property={property} setErr={setErr} />}
    </div>)
}

const byDelivery = (items) => byRequest(items).map((g) => ({ ...g, sent_at: g.lines[0].sent_at, sent_by: g.lines[0].sent_by }))
