/** MY-DAY-1 — a staff member's own day: the strip on Today, and the panel a manager also opens from End of day. */
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Printer } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnP, btnG } from '../inventory/stockUi'
import { getMyDay, hospError } from '../../services/hospitality.service'
import { paperWidth, printSlipHtml } from '../invoices/printSlip'
import { Dialog } from './BookingScreenParts'
import { METHOD_NAME, dayName, itemCount, myDaySlip, nairaK, orderNotes, orderPlace, roomDetail, roomName, timeOf } from './myDayLogic'

const CARD = { border: `1px solid ${ds.border}`, borderRadius: 14, padding: '12px 14px' }
const ROW = { display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid #EEF0F4', fontSize: 14 }
const SUB = { display: 'block', fontSize: 12.5, color: ds.gray }
const TAG = { Paid: ['#E4F5EC', '#14663F'], 'On room bill': ['#FFF3D6', '#7A5300'], Cancelled: ['#FDECEC', '#9B1C1C'], Owing: ['#FDECEC', '#9B1C1C'] }

const Tag = ({ t }) => { const [bg, fg] = TAG[t] || ['#EEF0F4', ds.gray]; return <span style={{ fontSize: 12, fontWeight: 700, background: bg, color: fg, borderRadius: 20, padding: '3px 10px', whiteSpace: 'nowrap' }}>{t}</span> }
const Money = ({ k, off }) => <b style={{ minWidth: 72, textAlign: 'right', whiteSpace: 'nowrap', textDecoration: off ? 'line-through' : 'none' }}>{nairaK(k)}</b>
const Head = ({ a, b }) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontWeight: 700, fontSize: 15, marginBottom: 6 }}><span>{a}</span><span>{b}</span></div>
function Line({ title, sub, tag, kobo }) {
  return <div style={ROW}><span style={{ flex: 1, minWidth: 0, fontWeight: 700 }}>{title}<span style={{ ...SUB, fontWeight: 500 }}>{sub}</span></span>{tag && <Tag t={tag} />}<Money k={kobo} off={tag === 'Cancelled'} /></div>
}

function Order({ o }) {
  const [open, setOpen] = useState(false)
  const Chev = open ? ChevronDown : ChevronRight
  return (
    <div style={{ borderTop: '1px solid #EEF0F4' }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ ...ROW, borderTop: 0, width: '100%', minHeight: 48, background: 'none', border: 0, textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer' }}>
        <Chev size={16} aria-hidden="true" style={{ flex: 'none' }} />
        <span style={{ flex: 1, minWidth: 0, fontWeight: 700 }}>#{o.number} · {orderPlace(o)}<span style={{ ...SUB, fontWeight: 500 }}>{timeOf(o.time)} · {itemCount(o)} item{itemCount(o) === 1 ? '' : 's'}</span></span>
        <Tag t={o.tag} /><Money k={o.total_kobo} off={o.tag === 'Cancelled'} />
      </button>
      {open && (
        <div style={{ background: '#F6F8FC', borderRadius: 10, padding: '8px 12px', marginBottom: 8, fontSize: 13.5 }}>
          {o.lines.map((l, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, padding: '3px 0' }}>
              <span style={{ width: 30, color: ds.gray }}>{l.quantity}×</span><span style={{ flex: 1, minWidth: 0 }}>{l.name}{l.comp ? ' (complimentary)' : ''}<span style={SUB}>@ {nairaK(l.price_kobo)}</span></span><span style={{ whiteSpace: 'nowrap' }}>{nairaK(l.total_kobo)}</span>
            </div>))}
          {o.charges_kobo > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}><span>Charges</span><span>{nairaK(o.charges_kobo)}</span></div>}
          {orderNotes(o).map((t) => <div key={t} style={{ color: ds.gray, fontSize: 12.5, borderTop: `1px solid ${ds.border}`, marginTop: 4, paddingTop: 5 }}>{t}</div>)}
        </div>)}
    </div>)
}

export function MyDayPanel({ propertyId, userId, date, onClose }) {
  const phone = useIsMobile(700)
  const [day, setDay] = useState(date || '')
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setData(null); setErr('')
    getMyDay({ property_id: propertyId || undefined, user_id: userId || undefined, day: day || undefined })
      .then((x) => { if (live) setData(x) }).catch((e) => { if (live) setErr(hospError(e)) })
    return () => { live = false }
  }, [propertyId, userId, day])
  const d = data
  const empty = d && !d.collected_kobo && !d.rooms.length && !d.orders.length && !d.games.length && !d.services.length
  const tab = (value, label) => <button type="button" style={{ ...((day || d?.today) === value ? btnP : btnG), minHeight: 40 }} onClick={() => setDay(value)}>{label}</button>
  return (
    <Dialog title={userId ? `${d?.name || 'Staff'}: the day` : 'My day'} subtitle={d ? `${dayName(d.day)} · ${d.name}` : ''} onClose={onClose} phone={phone} width={620}>
      <div style={{ display: 'grid', gap: 10, fontFamily: ds.fontDm, color: ds.dark }}>
        {err && <div role="alert" style={{ color: '#9B1C1C' }}>{err}</div>}
        {!d && !err && <div style={{ color: ds.gray, padding: '20px 0' }}>Loading…</div>}
        {d && (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!date && <>{tab(d.today, 'Today')}{tab(d.yesterday, 'Yesterday')}</>}
              <button type="button" style={{ ...btnG, minHeight: 40, marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => printSlipHtml(myDaySlip(d, d.business || 'Hotel', paperWidth()))}><Printer size={16} aria-hidden="true" />Print</button>
            </div>
            <div style={CARD}>
              <Head a={userId ? 'Money collected' : 'Collected by me'} b={nairaK(d.collected_kobo)} />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {d.by_method.map((m) => <div key={m.method} style={{ flex: '1 1 110px', background: '#F6F8FC', borderRadius: 10, padding: '8px 10px' }}><span style={{ fontSize: 12, color: ds.gray, display: 'block' }}>{METHOD_NAME[m.method] || m.method}</span><b style={{ fontSize: 16 }}>{nairaK(m.kobo)}</b></div>)}
              </div>
              {d.caution_in?.length > 0 && <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>Caution deposits taken (not sales): {d.caution_in.map((m) => `${METHOD_NAME[m.method] || m.method} ${nairaK(m.kobo)}`).join(', ')}</div>}
              {d.caution_back_kobo > 0 && <div style={{ fontSize: 13, color: '#9B1C1C', marginTop: 4 }}>Caution deposits returned: {nairaK(d.caution_back_kobo)}</div>}
              {d.given_back_kobo > 0 && <div style={{ fontSize: 13, color: '#9B1C1C', marginTop: 8 }}>Given back to guests: {nairaK(d.given_back_kobo)}</div>}
              {d.on_room_bill_kobo > 0 && <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>Also put on room bills, not collected: {nairaK(d.on_room_bill_kobo)}</div>}
            </div>
            {empty && <div style={{ color: ds.gray }}>Nothing recorded on this day yet.</div>}
            {d.rooms.length > 0 && <div style={CARD}><Head a={`Rooms booked (${d.rooms.length})`} b={nairaK(d.rooms_total_kobo)} />{d.rooms.map((r) => <Line key={r.id} title={roomName(r)} sub={roomDetail(r)} tag={r.tag} kobo={r.total_kobo} />)}</div>}
            {d.orders.length > 0 && <div style={CARD}><Head a={`Orders processed (${d.orders.length})`} b={nairaK(d.orders_total_kobo)} />{d.orders.map((o) => <Order key={o.id} o={o} />)}</div>}
            {d.games.length + d.services.length > 0 && (
              <div style={CARD}><Head a={`Services and games (${d.games.length + d.services.length})`} b={nairaK(d.services_total_kobo)} />
                {d.games.map((o) => <Order key={o.id} o={o} />)}
                {d.services.map((s) => <Line key={s.id} title={`${s.title}${s.room ? ` · Room ${s.room}` : ''}`} sub={[timeOf(s.time), ...s.lines.map((l) => `${l.quantity}× ${l.name}`)].join(' · ')} tag={s.tag} kobo={s.total_kobo} />)}
              </div>)}
            {d.other.length > 0 && <div style={CARD}><Head a="Other money received" b="" />{d.other.map((o, i) => <Line key={i} title={o.label} sub={`${timeOf(o.time)} · ${METHOD_NAME[o.method] || o.method}`} kobo={o.kobo} />)}</div>}
          </>)}
      </div>
    </Dialog>)
}

/** The quiet line above Today: what I have collected so far. */
export default function MyDayStrip({ propertyId, refresh }) {
  const [total, setTotal] = useState(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    getMyDay({ property_id: propertyId }).then((x) => { if (live) setTotal(x.collected_kobo) }).catch(() => { if (live) setTotal(null) })
    return () => { live = false }
  }, [propertyId, refresh, open])
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 48, padding: '6px 16px', marginBottom: 12, background: '#fff', border: '1px solid #BCD0F5', borderRadius: 12, fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer', textAlign: 'left' }}>
        <b style={{ flex: 1 }}>My day</b>
        {total != null && <><span style={{ fontSize: 13.5, color: ds.gray }}>Collected by me</span><b style={{ fontSize: 19 }}>{nairaK(total)}</b></>}
        <ChevronRight size={17} aria-hidden="true" />
      </button>
      {open && <MyDayPanel propertyId={propertyId} onClose={() => setOpen(false)} />}
    </>)
}
