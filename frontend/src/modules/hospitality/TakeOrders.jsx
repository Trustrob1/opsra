/**
 * frontend/src/modules/hospitality/TakeOrders.jsx
 * POS stage 2: the order taker's screen (waiters, housekeepers). Two things only: take a new order, and see the orders they
 * took with what is ready to carry. No money here: a cashier takes payment.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Check, List, Plus, Send } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, disabled, naira } from '../inventory/stockUi'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { Segmented, QuietTabs } from './toolbarUi'
import { Dot } from './listUi'
import TablePicker from './TablePicker'
import { OrderScreen } from './OrdersModule'
import { TILE, nextForTaker, tableOrRoom, rememberedPoint, rememberPoint } from './takeLogic'
import { getMyOrders, getSalesPoints, sendOrder, setLineStatus, deliverOrder, hospError, toNaira } from '../../services/hospitality.service'

const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h` }
const wide = { width: '100%', minHeight: 48, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, boxSizing: 'border-box' }

function MyOrder({ o, busy, onOpen, onAct }) {
  const next = nextForTaker(o)
  const ready = o.state === 'ready'
  return (
    <div style={{ ...card, padding: 12, ...(ready ? { background: TILE.ready[3], borderColor: TILE.ready[4] } : {}) }}>
      <button type="button" onClick={() => onOpen(o.id, false)} style={{ display: 'block', width: '100%', border: 0, background: 'none', padding: 0, textAlign: 'left', font: 'inherit', cursor: 'pointer' }}>
        <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><strong style={{ fontSize: 18, color: ds.dark }}>{tableOrRoom(o)}</strong><Dot k={o.state} /></span>
        <span style={{ display: 'block', color: ds.gray, fontSize: 13 }}>{[`#${o.number}`, o.guest_name, ago(o.opened_at), naira(toNaira(o.total_kobo))].filter(Boolean).join(' · ')}</span>
      </button>
      {o.lines.map((l) => (
        <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, borderTop: `1px solid ${ds.border}`, marginTop: 8, paddingTop: 8, fontSize: 14, color: ds.dark }}>
          <span style={{ minWidth: 0 }}><strong>{l.quantity} × {l.name}</strong>{l.note && <span style={{ display: 'block', color: '#7A5300', fontSize: 13, fontWeight: 700 }}>{l.note}</span>}</span>
          <span style={{ textAlign: 'right', flex: 'none' }}><Dot k={l.status} />{l.status === 'ready' && <span style={{ display: 'block', color: ds.gray, fontSize: 12 }}>at {l.made_at}</span>}</span>
        </div>))}
      <div style={{ marginTop: 10 }}>
        {next === 'send' && <button type="button" style={disabled({ ...btnP, ...wide }, busy)} disabled={busy} onClick={() => onAct(() => sendOrder(o.id))}><Send size={16} aria-hidden="true" />Send order</button>}
        {next === 'serve' && <button type="button" style={disabled({ ...btnP, ...wide }, busy)} disabled={busy} onClick={() => onAct(async () => { for (const l of o.lines.filter((x) => x.status === 'ready')) await setLineStatus(l.id, 'served') })}><Check size={16} aria-hidden="true" />Mark served</button>}
        {next === 'deliver' && <><button type="button" style={disabled({ ...btnP, ...wide }, busy)} disabled={busy} onClick={() => onAct(() => deliverOrder(o.id))}><Check size={16} aria-hidden="true" />Delivered to the room</button>
          <div style={{ textAlign: 'center', color: ds.gray, fontSize: 12.5, marginTop: 5 }}>Adds {naira(toNaira(o.total_kobo))} to the room bill.</div></>}
        {next === 'add' && <button type="button" style={{ ...btnG, ...wide }} onClick={() => onOpen(o.id, true)}><Plus size={16} aria-hidden="true" />Add to this order</button>}
      </div>
    </div>)
}

export default function TakeOrders({ property, setErr, start }) {
  const [startCat] = useState(start?.cat || '')          // QUICK-1
  const phone = useIsMobile()
  const user = useAuthStore((s) => s.user)
  const [info, setInfo] = useState(null)
  const [chosen, setChosen] = useState(() => rememberedPoint(property.id))
  const [view, setView] = useState('new')
  const [mine, setMine] = useState(null)
  const [current, setCurrent] = useState(null)             // { id, adding }
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => getMyOrders(property.id).then(setMine).catch((e) => setErr(hospError(e))), [property.id, setErr])
  useEffect(() => { getSalesPoints(property.id).then(setInfo).catch(() => setInfo({ points: [], chosen: false, rooms: true })) }, [property.id])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 15000); return () => clearInterval(t) }, [load])
  const points = (info?.points || []).filter((p) => p.is_active !== false)
  const point = points.find((p) => p.id === chosen) || points[0]
  const open = (id, adding) => { setErr(''); setCurrent({ id, adding }) }
  const back = () => { setCurrent(null); load() }
  const act = async (fn) => {
    setBusy(true); setErr('')
    try { await fn() } catch (e) { setErr(hospError(e)) } finally { await load(); setBusy(false) }
  }
  if (current) return <OrderScreen key={current.id} orderId={current.id} property={property} taker startAdding={current.adding} startCat={startCat} onBack={back} onDeleted={back} onChanged={load} />
  if (!info) return <div style={{ color: ds.gray }}><Loading icon="sales" text="Getting the till ready…" /></div>
  const ready = (mine || []).filter((o) => o.state === 'ready').length
  return (
    <div style={{ display: 'grid', gap: 10, maxWidth: view === 'mine' ? 560 : 900 }}>
      <Segmented tabs grow={phone} label="Orders" value={view} onChange={setView}
        items={[['new', <span key="n" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Plus size={15} aria-hidden="true" />New order</span>],
          ['mine', <span key="m" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><List size={15} aria-hidden="true" />My orders{mine?.length ? ` ${mine.length}` : ''}</span>, ready > 0 ? <span key="r" aria-label={`${ready} ready`} style={{ marginLeft: 6, background: '#12805C', color: '#fff', borderRadius: 999, padding: '1px 7px', fontSize: 12 }}>{ready} ready</span> : null]]} />
      {view === 'new' ? (
        <>
          {points.length > 1 && <QuietTabs label="Sales point" phone={phone} items={points.map((p) => [p.id, p.name])} value={point?.id || ''} onChange={(id) => { setChosen(id); rememberPoint(property.id, id) }} />}
          <TablePicker property={property} point={point} info={info} phone={phone} preferRooms={user?.roles?.permissions?.housekeeping === true} onOpen={open} />
        </>
      ) : !mine ? <div style={{ color: ds.gray }}><Loading list /></div> : mine.length === 0
        ? <p style={{ color: ds.gray, margin: 0 }}>You have no open orders.</p>
        : <div style={{ display: 'grid', gap: 10 }}>{mine.map((o) => <MyOrder key={o.id} o={o} busy={busy} onOpen={open} onAct={act} />)}</div>}
    </div>)
}
