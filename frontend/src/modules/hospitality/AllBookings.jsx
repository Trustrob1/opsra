/**
 * frontend/src/modules/hospitality/AllBookings.jsx
 * REPORT-2 — Reservations > Bookings: the table of bookings. BOOKINGS-FILTER-1: BookingsTab reads and filters; this only
 * draws the rows, with what each booking owes. On a phone each booking is a short card.
 */
import Loading from '../../components/Loading'
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnG, nairaShort } from '../inventory/stockUi'
import { niceDay, toNaira } from '../../services/hospitality.service'
import { GroupChip } from './TodayRow'
import { sourceLabel } from './sources'
import { balanceOf } from './bookingsLogic'
import { HAIR } from './toolbarStyles'

const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show' }
const STATUS_LOOK = {
  confirmed: ['#3B4254', '#EEF0F4'], held: ['#7A5300', '#FFF1D6'], checked_in: ['#1B43B8', '#E8EEFD'],
  checked_out: ['#136B3A', '#E3F4EA'], cancelled: ['#9B1C1C', '#FBE4E4'], no_show: ['#7A5300', '#FFF1D6'],
}
const money = (k) => nairaShort(toNaira(k))

function StatusPill({ status }) {
  const [fg, bg] = STATUS_LOOK[status] || STATUS_LOOK.confirmed
  return <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: bg, color: fg, whiteSpace: 'nowrap' }}>{STATUS[status] || status}</span>
}

function Balance({ r, phone }) {
  const b = balanceOf(r)
  if (b.kind === 'owes') return <b style={{ color: '#9B1C1C' }}>{phone ? 'Owes ' : ''}{money(b.kobo)}</b>
  if (b.kind === 'left') return <b style={{ color: '#136B3A' }}>{money(b.kobo)} left</b>
  return <span style={{ color: ds.gray, fontWeight: 600 }}>{b.kind === 'paid' ? 'Paid' : '—'}</span>
}

const cols = { display: 'grid', gridTemplateColumns: 'minmax(0,1.7fr) minmax(0,1fr) minmax(0,1.3fr) 56px minmax(0,1fr) 100px 112px 104px 16px', gap: 12, alignItems: 'center', padding: '0 16px' }

export default function AllBookings({ rows, dir = 1, onSort, onOpen, onOpenGroup, empty, onClear }) {
  const phone = useIsMobile()
  if (!rows) return <div style={{ padding: 18, color: ds.gray }}><Loading list /></div>
  if (!rows.length) return (
    <div style={{ padding: '28px 16px', textAlign: 'center', color: ds.gray }}>
      {empty}{onClear && <div style={{ marginTop: 10 }}><button type="button" style={{ ...btnG, minHeight: 38 }} onClick={onClear}>Clear filters</button></div>}
    </div>)
  if (phone) return (
    <div>
      {rows.map((r) => (
        <button key={r.id} type="button" onClick={() => onOpen(r.id)} style={{ display: 'grid', gap: 3, width: '100%', padding: '10px 12px', border: 0, borderBottom: `1px solid ${HAIR}`, background: 'none', cursor: 'pointer', fontFamily: ds.fontDm, textAlign: 'left', color: ds.dark }}>
          <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b style={{ fontSize: 15 }}>{r.guest_name}</b><StatusPill status={r.status} /></span>
          <span style={{ fontSize: 13, color: ds.gray }}>{r.unit_number || 'No room'} · {niceDay(r.check_in)} to {niceDay(r.check_out)} · {sourceLabel(r.source)}</span>
          <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13.5 }}><b>{r.total_kobo != null ? money(r.total_kobo) : '—'}</b><Balance r={r} phone /></span>
        </button>))}
    </div>)
  const Arrow = dir > 0 ? ArrowUp : ArrowDown
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 940 }}>
        <div style={{ ...cols, minHeight: 40, borderBottom: `1px solid ${ds.border}`, color: ds.gray, fontSize: 12, fontWeight: 700 }}>
          <span>Guest</span><span>Room</span>
          <button type="button" onClick={onSort} aria-label={`Sorted by stay date, ${dir > 0 ? 'earliest' : 'latest'} first. Change the order`} style={{ display: 'flex', alignItems: 'center', gap: 4, border: 0, background: 'none', padding: 0, minHeight: 36, cursor: 'pointer', font: 'inherit', color: ds.dark }}>Stay<Arrow size={13} aria-hidden="true" /></button>
          <span>Nights</span><span>Booked through</span><span style={{ textAlign: 'right' }}>Room total</span><span style={{ textAlign: 'right' }}>Balance</span><span>Status</span><span />
        </div>
        {rows.map((r) => (
          <div key={r.id} style={{ ...cols, position: 'relative', minHeight: 58, borderBottom: `1px solid ${HAIR}`, color: ds.dark, fontSize: 14 }}>
            <button type="button" onClick={() => onOpen(r.id)} aria-label={`Open booking for ${r.guest_name}`} style={{ position: 'absolute', inset: 0, border: 0, background: 'none', cursor: 'pointer' }} />
            <span style={{ minWidth: 0 }}>
              <b style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.guest_name}</b>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', color: ds.gray, fontSize: 12.5 }}>{r.guest_phone || ''}{r.group_id && onOpenGroup && <span style={{ position: 'relative' }}><GroupChip id={r.group_id} onOpenGroup={onOpenGroup} /></span>}</span>
            </span>
            <span style={{ minWidth: 0 }}><b style={{ display: 'block' }}>{r.unit_number || '—'}</b><span style={{ display: 'block', color: ds.gray, fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.type_name}</span></span>
            <span>{niceDay(r.check_in)} to {niceDay(r.check_out)}</span>
            <span>{r.nights ?? '—'}</span>
            <span>{sourceLabel(r.source)}</span>
            <span style={{ textAlign: 'right', fontWeight: 600 }}>{r.total_kobo != null ? money(r.total_kobo) : '—'}</span>
            <span style={{ textAlign: 'right' }}><Balance r={r} /></span>
            <span><StatusPill status={r.status} /></span>
            <ChevronRight size={16} color="#98A2B3" aria-hidden="true" />
          </div>))}
      </div>
    </div>
  )
}
