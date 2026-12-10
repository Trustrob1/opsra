/**
 * frontend/src/modules/hospitality/AllBookings.jsx
 * REPORT-2 — Reservations > All bookings: filter by stay dates, status and how the guest booked, with the count and room total
 * for each channel, and a download of what is on screen. Reports open this list with the channel already chosen.
 */
import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import { getReservations, hospError, isoToday, addDays, niceDay, toNaira } from '../../services/hospitality.service'
import { GroupChip } from './TodayRow'
import { sourceLabel } from './sources'
import { STATUS_FILTERS, channelTotals, byChannel, roomTotal, roomNights, toCsv } from './bookingsLogic'

const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show' }
const STATUS_LOOK = {
  confirmed: ['#3B4254', '#EEF0F4'], held: ['#8A5A00', '#FFF1D6'], checked_in: ['#1B43B8', '#E8EEFD'],
  checked_out: ['#136B3A', '#DDF3E6'], cancelled: ['#9B1C1C', '#FBE4E4'], no_show: ['#8A5A00', '#FFF1D6'],
}
// [key, label, first day, day after the last]
const PERIODS = () => {
  const t = isoToday()
  return [
    ['near', 'Last 30 days and next 6 months', addDays(t, -30), addDays(t, 180)],
    ['today', 'Today', t, addDays(t, 1)],
    ['week', 'Last 7 days', addDays(t, -6), addDays(t, 1)],
    ['month', 'Last 30 days', addDays(t, -29), addDays(t, 1)],
    ['next', 'Next 30 days', t, addDays(t, 30)],
    ['custom', 'Choose dates', null, null],
  ]
}
const money = (k) => nairaShort(toNaira(k))
const initials = (n) => String(n || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()

function StatusPill({ status }) {
  const [fg, bg] = STATUS_LOOK[status] || STATUS_LOOK.confirmed
  return <span style={{ fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: bg, color: fg, whiteSpace: 'nowrap' }}>{STATUS[status] || status}</span>
}

export default function AllBookings({ property, refreshKey, onOpen, onOpenGroup, initial }) {
  const mobile = useIsMobile()
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [period, setPeriod] = useState(initial?.from ? 'custom' : 'near')
  const [from, setFrom] = useState(initial?.from || addDays(isoToday(), -6))
  const [to, setTo] = useState(initial?.to || isoToday())          // the last day shown
  const [status, setStatus] = useState(initial?.status || 'all')
  const [channel, setChannel] = useState(initial?.source || 'all')
  const [err, setErr] = useState('')
  const chosen = PERIODS().find((p) => p[0] === period)
  const start = chosen[2] || from
  const end = chosen[3] || addDays(to, 1)

  useEffect(() => {
    let live = true
    getReservations(property.id, { start, end })
      .then((x) => { if (live) { setRows(x); setErr('') } }).catch((e) => { if (live) { setRows([]); setErr(hospError(e)) } })
    return () => { live = false }
  }, [property.id, refreshKey, start, end])

  const needle = q.trim().toLowerCase()
  const keep = STATUS_FILTERS.find((x) => x[0] === status)[2]
  const base = (rows || []).filter(keep).filter((r) => !needle || `${r.guest_name} ${r.guest_phone || ''} ${r.unit_number || ''}`.toLowerCase().includes(needle))
  const totals = channelTotals(base)
  const shown = byChannel(base, channel)
  const nights = roomNights(shown)
  const download = () => {
    const csv = toCsv(['Guest', 'Phone', 'Room', 'Room type', 'Check-in', 'Check-out', 'Nights', 'Booked through', 'Room total (NGN)', 'Status'],
      shown.map((r) => [r.guest_name, r.guest_phone || '', r.unit_number || '', r.type_name || '', r.check_in, r.check_out, r.nights ?? '', sourceLabel(r.source), r.total_kobo != null ? toNaira(r.total_kobo) : '', STATUS[r.status] || r.status]))
    const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `bookings ${start} to ${addDays(end, -1)}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const heads = ['Guest', 'Room', 'Stay', 'Nights', 'Booked through', 'Room total', 'Status']
  const cols = { display: 'grid', gridTemplateColumns: '1.6fr 1fr 1.5fr 70px 1.2fr 1fr 120px', gap: 12, alignItems: 'center' }
  const sel = { ...inp, width: 'auto', minHeight: 44 }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="Stay dates" style={sel} value={period} onChange={(e) => { setRows(null); setPeriod(e.target.value) }}>
          {PERIODS().map(([k, l]) => <option key={k} value={k}>{k === 'custom' ? l : `Stays: ${l}`}</option>)}</select>
        {period === 'custom' && <>
          <input aria-label="From" type="date" style={sel} value={from} max={to} onChange={(e) => { if (e.target.value) { setRows(null); setFrom(e.target.value) } }} />
          <input aria-label="To" type="date" style={sel} value={to} min={from} onChange={(e) => { if (e.target.value) { setRows(null); setTo(e.target.value) } }} /></>}
        <select aria-label="Status" style={sel} value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUS_FILTERS.map(([k, l]) => <option key={k} value={k}>Status: {l}</option>)}</select>
        <input aria-label="Search guest, phone or room" placeholder="Search guest, phone or room" style={{ ...inp, flex: '1 1 220px', minHeight: 44 }} value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" style={disabled({ ...btnG, minHeight: 44 }, !shown.length)} disabled={!shown.length} onClick={download}><Download size={16} aria-hidden="true" />Download list</button>
      </div>
      <div>
        <div style={{ ...lab, marginBottom: 6 }}>Booked through (tap to filter)</div>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${mobile ? 140 : 160}px, 1fr))`, gap: 8 }}>
          {totals.map((c) => (
            <button key={c.key} type="button" aria-pressed={channel === c.key} onClick={() => setChannel(c.key)}
              style={{ textAlign: 'left', padding: '10px 14px', borderRadius: 12, cursor: 'pointer', fontFamily: ds.fontDm, border: `1.5px solid ${channel === c.key ? ds.teal : ds.border}`, background: channel === c.key ? '#E0EAFF' : '#fff', color: ds.dark }}>
              <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700 }}>{c.label}</span>
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}><b style={{ fontSize: 20 }}>{c.count}</b><span style={{ fontSize: 13, color: ds.gray }}>{money(c.total_kobo)}</span></span>
            </button>))}
        </div>
      </div>
      {!rows ? <div style={{ color: ds.gray }}>Loading…</div> : shown.length === 0 ? <div style={{ ...card, color: ds.gray }}>No bookings match these filters.</div> : (
        <>
          <div style={{ color: ds.dark, fontWeight: 700 }}>{shown.length} booking{shown.length === 1 ? '' : 's'} · {nights} room night{nights === 1 ? '' : 's'} · {money(roomTotal(shown))}</div>
          {rows.length >= 500 && <div role="status" style={{ color: '#9A4B00', fontSize: 13.5 }}>Only the first 500 bookings are loaded, so these totals are not complete. Choose a shorter period.</div>}
          {mobile ? shown.map((r) => (
            <button key={r.id} type="button" onClick={() => onOpen(r.id)} style={{ ...card, padding: 12, textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, display: 'grid', gap: 4, color: ds.dark }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{r.guest_name}</b><StatusPill status={r.status} /></span>
              <span style={{ fontSize: 13.5, color: ds.gray }}>Room {r.unit_number || '—'} · {niceDay(r.check_in)} to {niceDay(r.check_out)}</span>
              <span style={{ fontSize: 13.5, color: ds.gray }}>{sourceLabel(r.source)}{r.total_kobo != null ? ` · ${money(r.total_kobo)}` : ''}</span>
            </button>)) : (
            <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
              <div style={{ minWidth: 900 }}>
                <div style={{ ...cols, padding: '10px 18px', borderBottom: `1px solid ${ds.border}`, color: ds.gray, fontSize: 12, fontWeight: 700, letterSpacing: '.06em' }}>{heads.map((h) => <span key={h}>{h.toUpperCase()}</span>)}</div>
                {shown.map((r) => (
                  <button key={r.id} type="button" onClick={() => onOpen(r.id)} aria-label={`Open booking for ${r.guest_name}`}
                    style={{ ...cols, width: '100%', textAlign: 'left', padding: '12px 18px', background: '#fff', border: 0, borderBottom: `1px solid ${ds.border}`, cursor: 'pointer', font: 'inherit', color: ds.dark, minHeight: 56 }}>
                    <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                      <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: '50%', background: (STATUS_LOOK[r.status] || STATUS_LOOK.confirmed)[1], color: (STATUS_LOOK[r.status] || STATUS_LOOK.confirmed)[0], display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13, flex: '0 0 34px' }}>{initials(r.guest_name)}</span>
                      <span style={{ minWidth: 0 }}><b>{r.guest_name}</b>{r.group_id && onOpenGroup && <> <GroupChip id={r.group_id} onOpenGroup={onOpenGroup} /></>}<br /><span style={{ color: ds.gray, fontSize: 12 }}>{r.guest_phone || 'No phone'}</span></span>
                    </span>
                    <span><b>{r.unit_number || '—'}</b><br /><span style={{ color: ds.gray, fontSize: 12 }}>{r.type_name}</span></span>
                    <span>{niceDay(r.check_in)} to {niceDay(r.check_out)}</span>
                    <span>{r.nights ?? '—'}</span>
                    <span>{sourceLabel(r.source)}</span>
                    <b>{r.total_kobo != null ? money(r.total_kobo) : '—'}</b>
                    <StatusPill status={r.status} />
                  </button>))}
              </div>
            </div>)}
        </>)}
      <div style={{ color: ds.gray, fontSize: 13 }}>Totals are the full room price of each booking that touches these dates, without cancelled or no-show ones. Tap a booking to take payment, check in or out.</div>
    </div>
  )
}
