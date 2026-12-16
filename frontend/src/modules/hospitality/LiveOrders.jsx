/**
 * frontend/src/modules/hospitality/LiveOrders.jsx
 * LIVE-1 - Restaurant & Bar > Live orders: every order not served yet, by stage, oldest first, with a timer that turns red when it is late.
 * Read only: Start and Ready stay on the Kitchen & bar tab. Tap an order to see its items; managers, cashiers and the front desk can open the full order.
 * Phone: one list, tap a stage to narrow it, the order opens in a sheet from the bottom. Laptop: three columns and the order opens beside them.
 */
import { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { pill } from './tabPill'
import { inp, btnG } from '../inventory/stockUi'
import { outline } from './toolbarStyles'
import { useIsMobile } from '../../hooks/useIsMobile'
import { playAlert } from '../../utils/sound'
import { getLiveOrders, hospError } from '../../services/hospitality.service'
import { OrderScreen } from './OrdersModule'
import { STAGES, STAGE_WORD, waitText, whereText, itemsText, placesText, shown, newlyLate, lateIds, tiles } from './liveLogic'

const OUTLET = { restaurant: 'Restaurant', bar: 'Bar', room_service: 'Room service' }
const RED = ['#8A1C1C', '#FBE4E4', '#E4A0A0']
const TONE = { in_kitchen: ['#1B43B8', '#E8EFFD'], preparing: ['#8A5A00', '#FFF1D6'], ready: ['#1B6B3A', '#E3F5EA'], served: ['#1B6B3A', '#E3F5EA'] }
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '')
const delay = () => (document.visibilityState === 'hidden' ? 30000 : 10000)

function Chip({ tone, children }) {
  return <span style={{ background: tone[1], color: tone[0], fontWeight: 700, fontSize: 12, padding: '2px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{children}</span>
}

function OrderCard({ o, on, onOpen }) {
  const late = o.late
  return (
    <button type="button" onClick={onOpen} aria-label={`${whereText(o, OUTLET)}, ${waitText(o.wait_minutes)}${late ? ', late' : ''}, ${STAGE_WORD[o.stage]}`}
      style={{ display: 'grid', gap: 5, width: '100%', textAlign: 'left', font: 'inherit', cursor: 'pointer', background: '#fff', padding: '12px 14px', borderRadius: 12, boxSizing: 'border-box',
        border: `${on ? 2 : 1}px solid ${late ? '#D14343' : on ? ds.teal : ds.border}` }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <b style={{ fontSize: 16, color: ds.dark }}>{whereText(o, OUTLET)}</b>
        <Chip tone={late ? RED : ['#3F4654', '#EEF0F4']}>{late ? `${waitText(o.wait_minutes)} · Late` : waitText(o.wait_minutes)}</Chip>
      </span>
      <span style={{ fontSize: 14, color: ds.dark, lineHeight: 1.45 }}>{itemsText(o)}</span>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', fontSize: 12.5, color: ds.gray }}>
        <span>{[placesText(o), o.taken_by].filter(Boolean).join(' · ')}</span>
        <Chip tone={TONE[o.stage]}>{STAGE_WORD[o.stage]}</Chip>
      </span>
    </button>)
}

function Detail({ o, late, canOpen, onOpen, onClose, sheet }) {
  const body = (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <div><div style={{ fontSize: 19, fontWeight: 800, color: ds.dark }}>{whereText(o, OUTLET)}</div>
          <div style={{ fontSize: 13, color: ds.gray }}>{[`Order #${o.number}`, o.taken_by && `taken by ${o.taken_by}`, o.guest_name].filter(Boolean).join(' · ')}</div></div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Chip tone={o.late ? RED : ['#3F4654', '#EEF0F4']}>{o.late ? `${waitText(o.wait_minutes)} · Late` : waitText(o.wait_minutes)}</Chip>
          <button type="button" aria-label="Close" onClick={onClose} style={{ ...outline(false), minWidth: 36, justifyContent: 'center', padding: 0 }}><X size={16} aria-hidden="true" /></button>
        </div>
      </div>
      {o.note && <div style={{ color: '#7A5300', background: '#FFF1D6', borderRadius: 6, padding: '4px 9px', fontSize: 13, fontWeight: 700 }}>{o.note}</div>}
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, background: '#fff' }}>
        {o.lines.map((l, i) => (
          <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '10px 12px', borderTop: i ? `1px solid ${ds.border}` : 0 }}>
            <span><span style={{ display: 'block', fontWeight: 700, fontSize: 14, color: ds.dark }}>{l.quantity} {l.name}</span>
              <span style={{ fontSize: 12.5, color: ds.gray }}>{[l.place === 'bar' ? 'Bar' : 'Kitchen', l.served_at ? `served ${clock(l.served_at)}` : l.ready_at ? `ready ${clock(l.ready_at)}` : l.sent_at ? `sent ${clock(l.sent_at)}` : ''].filter(Boolean).join(' · ')}</span></span>
            <Chip tone={TONE[l.status] || TONE.served}>{STAGE_WORD[l.status === 'sent' ? 'in_kitchen' : l.status] || 'Served'}</Chip>
          </div>))}
      </div>
      <div style={{ fontSize: 13, color: ds.gray }}>Sent at {clock(o.sent_at)}. Late time is {late[o.places.includes('bar') && !o.places.includes('kitchen') ? 'bar' : 'kitchen']} minutes.</div>
      {canOpen && <button type="button" onClick={onOpen} style={{ ...btnG, minHeight: 44, width: '100%' }}>Open the full order</button>}
    </div>)
  if (!sheet) return <aside aria-label="Order" style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, padding: 16, width: 340, flex: 'none', boxSizing: 'border-box' }}>{body}</aside>
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal, background: 'rgba(15,27,45,.45)', display: 'flex', alignItems: 'flex-end' }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Order" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
        style={{ width: '100%', maxHeight: '85vh', overflowY: 'auto', background: '#fff', borderRadius: '18px 18px 0 0', padding: '16px 16px 22px', boxSizing: 'border-box' }}>{body}</div>
    </div>)
}

export default function LiveOrders({ property, setErr, canOpen = false }) {
  const phone = useIsMobile()
  const [place, setPlace] = useState('all')
  const [stage, setStage] = useState('')
  const [q, setQ] = useState('')
  const [data, setData] = useState(null)
  const [pick, setPick] = useState('')
  const [full, setFull] = useState('')
  const prev = useRef(null)
  useEffect(() => {
    let alive = true
    let timer
    prev.current = null
    const tick = () => getLiveOrders(property.id, place).then((d) => {
      if (!alive) return
      if (newlyLate(prev.current, d.orders).length) playAlert('chime')
      prev.current = lateIds(d.orders)
      setData(d)
    }).catch((e) => { if (alive) setErr(hospError(e)) })
    const loop = () => { tick(); timer = setTimeout(loop, delay()) }
    const back = () => { if (document.visibilityState === 'visible') { clearTimeout(timer); loop() } }
    loop()
    document.addEventListener('visibilitychange', back)
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back) }
  }, [property.id, place, setErr])
  const orders = data?.orders || []
  const list = shown(orders, phone ? stage : '', q)
  const chosen = orders.find((o) => o.order_id === pick)
  const open = (o) => setPick(o.order_id === pick ? '' : o.order_id)
  const counts = data?.counts
  const tile = ([label, value, kind]) => (
    <div key={label} style={{ flex: 1, minWidth: 0, background: kind === 'late' && value ? RED[1] : '#fff', border: `1px solid ${kind === 'late' && value ? RED[2] : ds.border}`, borderRadius: 12, padding: '8px 12px' }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: kind === 'late' && value ? RED[0] : ds.gray }}>{label}</div>
      <div style={{ fontSize: phone ? 22 : 24, fontWeight: 800, color: kind === 'late' && value ? RED[0] : ds.dark }}>{value}</div>
    </div>)
  const detail = chosen && <Detail o={chosen} late={data.late_minutes} canOpen={canOpen} sheet={phone} onClose={() => setPick('')} onOpen={() => setFull(chosen.order_id)} />
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {counts && (
        <div style={{ display: 'flex', gap: phone ? 8 : 12 }}>
          {(phone ? tiles(counts).filter(([l]) => ['Live now', 'Late', 'Average wait'].includes(l)) : tiles(counts)).map(tile)}
        </div>)}
      {phone && counts && (
        <div style={{ display: 'flex', gap: 6 }} role="group" aria-label="Stage">
          {STAGES.map(([id, label]) => {
            const on = stage === id
            return (
              <button key={id} type="button" aria-pressed={on} onClick={() => setStage(on ? '' : id)}
                style={{ flex: 1, minHeight: 56, borderRadius: 12, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', cursor: 'pointer', fontFamily: ds.fontDm, color: on ? ds.tealDark : ds.dark }}>
                <span style={{ display: 'block', fontSize: 20, fontWeight: 800 }}>{counts[id]}</span><span style={{ fontSize: 12, fontWeight: 700, opacity: 0.85 }}>{label}</span>
              </button>)
          })}
        </div>)}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          {[['all', 'All'], ['kitchen', 'Kitchen'], ['bar', 'Bar']].map(([id, label]) => <button key={id} type="button" aria-pressed={place === id} style={{ ...pill(place === id), minHeight: 40 }} onClick={() => setPlace(id)}>{label}</button>)}
        </div>
        {!phone && (
          <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 320 }}>
            <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
            <input aria-label="Find an order" placeholder="Find a table, room or dish" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 40, boxSizing: 'border-box', paddingLeft: 36 }} />
          </div>)}
        <span style={{ color: ds.gray, fontSize: 13, marginLeft: phone ? 0 : 'auto' }}>Oldest first · updates every 10 seconds</span>
      </div>
      {!data ? <div style={{ color: ds.gray }}>Loading…</div> : orders.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>Nothing is waiting. New orders show up here by themselves.</p> : phone ? (
        <div style={{ display: 'grid', gap: 10 }}>
          {list.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>Nothing matches.</p> : list.map((o) => <OrderCard key={o.order_id} o={o} on={o.order_id === pick} onOpen={() => open(o)} />)}
        </div>) : (
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 14, alignItems: 'start' }}>
            {STAGES.map(([id, label]) => {
              const col = shown(orders, id, q)
              return (
                <section key={id} aria-label={label} style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
                  <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8, color: ds.dark }}>{label}<Chip tone={TONE[id]}>{col.length}</Chip></h3>
                  {col.map((o) => <OrderCard key={o.order_id} o={o} on={o.order_id === pick} onOpen={() => open(o)} />)}
                </section>)
            })}
          </div>
          {detail}
        </div>)}
      {phone && detail}
      {full && (
        <>
          <div onClick={() => setFull('')} style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 2, background: 'rgba(15,27,45,.35)' }} />
          <div role="dialog" aria-modal="true" aria-label="Order" onKeyDown={(e) => { if (e.key === 'Escape') setFull('') }}
            style={{ position: 'fixed', top: 0, right: 0, bottom: 0, zIndex: ds.z.modal + 3, width: phone ? '100%' : 'min(620px, 94vw)', background: '#F6F8FB', boxShadow: '-18px 0 44px rgba(16,24,40,.18)', overflowY: 'auto', padding: 12, boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
              <button type="button" autoFocus aria-label="Close" onClick={() => setFull('')} style={{ ...outline(false), minWidth: 40, justifyContent: 'center' }}><X size={16} aria-hidden="true" /></button>
            </div>
            <OrderScreen key={full} orderId={full} property={property} setErr={setErr} onDeleted={() => setFull('')} inPanel />
          </div>
        </>)}
    </div>
  )
}
