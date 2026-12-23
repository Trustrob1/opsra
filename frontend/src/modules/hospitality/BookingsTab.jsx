/**
 * frontend/src/modules/hospitality/BookingsTab.jsx
 * DASH-2 — Reservations > Bookings: one place for every list of bookings.
 * BOOKINGS-FILTER-1 — one filter row: Dates, Channel, Room type, Payment and Download; what is filtered shows as tags under it, with the totals.
 * RES-UNIFY-1 — one screen for every status. Reserved, In house, Checked out and Cancelled are filters (chips with counts), "Needs you now" cuts
 * across them, the booking group is a filter too, and "Group by" cuts the same list into sections (by status, booking group or arrival day).
 * Reserved rooms and group bookings are no longer separate screens: their data is joined to the bookings here, so every filter reaches them.
 */
import { useEffect, useMemo, useState } from 'react'
import { CalendarDays, CheckSquare, Download, Rows3, SlidersHorizontal } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnP, inp, errBox, nairaShort } from '../inventory/stockUi'
import { getReservations, getReservedRooms, listBookingGroups, hospError, isoToday, addDays, niceDay, toNaira } from '../../services/hospitality.service'
import ReservationsList from './ReservationsList'
import { Dialog } from './BookingScreenParts'
import { Drop, QuietTabs, Radios, Segmented, Tag } from './toolbarUi'
import { bar, outline } from './toolbarStyles'
import { sourceLabel } from './sources'
import { readScreen, writeScreen } from '../../utils/screenCache'   // RES-SPEED-1
import { STATUS_FILTERS, PAYMENTS, GROUP_FILTERS, GROUP_BY, balanceOf, byChannel, byGroup, byPayment, byStay, byType, channelTotals, mergeReserved, needsYou, searchRows, sectionsOf, summaryOf, toCsv } from './bookingsLogic'

const money = (k) => nairaShort(toNaira(k))
const VIEWS = [['all', 'All'], ['waiting', 'Reserved'], ['house', 'In house'], ['done', 'Checked out'], ['off', 'Cancelled']]
// [key, label, first day, day after the last]
const periods = () => {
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
const kind = (k) => STATUS_FILTERS.find((x) => x[0] === (k === 'waiting' ? 'coming' : k))[2]

export default function BookingsTab({ property, view, setView, initial, groupsView, canAct, refreshKey, q = '', onClearSearch, onOpen, onOpenGroup, onChanged }) {
  const phone = useIsMobile()
  const [opened] = useState(initial)
  const [by, setBy] = useState('stay')
  const [period, setPeriod] = useState(opened?.from ? 'custom' : 'near')
  const [from, setFrom] = useState(opened?.from || addDays(isoToday(), -6))
  const [to, setTo] = useState(opened?.to || isoToday())          // the last day shown
  const [channel, setChannel] = useState(opened?.source || 'all')
  const [type, setType] = useState('all')
  const [pay, setPay] = useState('all')
  const [groupFilter, setGroupFilter] = useState(view === 'groups' ? 'in' : 'any')   // the old Groups tab opens as "In a group", grouped by booking group
  const [groupBy, setGroupBy] = useState(view === 'groups' ? 'group' : null)          // null: by status on Reserved, otherwise no sections
  const [needs, setNeeds] = useState(view === 'groups' && groupsView === 'ended')      // "Needs you now" on top of the status
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState([])
  const [dir, setDir] = useState(0)                           // today first; the Stay heading changes it
  const [got, setGot] = useState(null)                         // { key, list }: rows only count for the dates they were read for
  const [around, setAround] = useState(null)                   // bookings around today whatever the filters, for a typed search
  const [err, setErr] = useState('')
  const [sheet, setSheet] = useState(false)
  const [house, setHouse] = useState([])                       // in-house guests with a spending-money transfer waiting
  const [rv, setRv] = useState(null)                           // what Reserved rooms knows: transfers waiting, overdue, holds
  const [groupList, setGroupList] = useState(null)             // every group booking, for the group headers

  const status = view === 'groups' ? 'all' : view
  const chosen = periods().find((p) => p[0] === period)
  const start = chosen[2] || from
  const end = chosen[3] || addDays(to, 1)
  const typing = q.trim().length >= 2
  const key = `${start}|${end}|${by}`
  const aroundKey = `${property.id}|${refreshKey}`
  const wide = around && around.key === aroundKey ? around.list : null
  const cacheName = `res-bookings:${property.id}:${key}`     // RES-SPEED-1: only the list the tab opens on is kept
  const [saved] = useState(() => ({ name: cacheName, list: readScreen(cacheName) }))
  const rows = got && got.key === key ? got.list : saved.name === cacheName ? saved.list : null

  useEffect(() => {
    let live = true
    getReservations(property.id, { start, end, by, bill: true })
      .then((x) => { if (live) { setGot({ key, list: x }); setErr(''); if (period === 'near' && by === 'stay') writeScreen(cacheName, x) } })
      .catch((e) => { if (live) { setGot((g) => (g?.key === key ? g : { key, list: (saved.name === cacheName && saved.list) || [] })); setErr(hospError(e)) } })
    return () => { live = false }
  }, [property.id, refreshKey, start, end, by, key, period, cacheName, saved])
  useEffect(() => {
    if (!typing || wide) return
    getReservations(property.id, { start: addDays(isoToday(), -90), end: addDays(isoToday(), 270) }).then((list) => setAround({ key: aroundKey, list })).catch(() => setAround({ key: aroundKey, list: [] }))
  }, [typing, wide, property.id, aroundKey])
  useEffect(() => {
    let live = true
    getReservedRooms(property.id).then((x) => { if (live) { setRv(x.rows || []); setHouse(x.house || []) } }).catch(() => {})
    listBookingGroups(property.id, 'all').then((x) => { if (live) setGroupList(x.groups || []) }).catch(() => {})
    return () => { live = false }
  }, [property.id, refreshKey])

  const groups = useMemo(() => new Map((groupList || []).map((g) => [g.id, g])), [groupList])
  const ended = useMemo(() => new Set((groupList || []).filter((g) => g.status === 'ended').map((g) => g.id)), [groupList])
  const joined = useMemo(() => (rows ? mergeReserved(rows, rv, house) : null), [rows, rv, house])

  const filtered = byGroup(byPayment(byType(searchRows(joined || [], q), type), pay), groupFilter)
  const channels = channelTotals(filtered)                                     // each channel's count under the other filters
  const base = byChannel(filtered, channel)
  const inStatus = base.filter(kind(status))
  const shown = needs ? inStatus.filter((r) => needsYou(r, ended)) : inStatus
  const sorted = byStay(shown, dir, isoToday())
  const mode = groupBy || (status === 'waiting' ? 'status' : 'none')
  const sections = sectionsOf(sorted, mode, { groups, ended, day: niceDay })
  const types = [...new Set((rows || []).map((r) => r.type_name).filter(Boolean))].sort()
  const hidden = typing && wide && rows ? searchRows(wide, q).filter((r) => !shown.some((x) => x.id === r.id)).length : 0
  const pickedNow = picked.filter((id) => shown.some((r) => r.id === id))
  const needsCount = base.filter((r) => needsYou(r, ended)).length

  const count = (k) => (rows ? base.filter(kind(k)).length : undefined)
  const views = view === 'stayed' ? [...VIEWS, ['stayed', 'Stayed in these dates']] : VIEWS
  const tabs = views.map(([k, l]) => [k, l, count(k)])

  const groupLabel = GROUP_FILTERS.find((g) => g[0] === groupFilter)[1]
  const modeLabel = GROUP_BY.find((g) => g[0] === mode)[1]
  const changed = period !== 'near' || by !== 'stay' || channel !== 'all' || type !== 'all' || pay !== 'all' || groupFilter !== 'any' || needs
  const clearAll = () => { setBy('stay'); setPeriod('near'); setChannel('all'); setType('all'); setPay('all'); setGroupFilter('any'); setNeeds(false) }
  const showEverything = () => { clearAll(); setView('all'); setPeriod('custom'); setFrom(addDays(isoToday(), -90)); setTo(addDays(isoToday(), 269)) }
  const selectOn = selecting || pickedNow.length > 0
  const toggleSelect = () => { if (selectOn) { setSelecting(false); setPicked([]) } else setSelecting(true) }

  const download = () => {
    const word = { owes: 'Owes', paid: 'Paid', left: 'Money left', none: '', unknown: '' }
    const csv = toCsv(['Guest', 'Phone', 'Room', 'Room type', 'Check-in', 'Check-out', 'Nights', 'Booked through', 'Room total (NGN)', 'Payment', 'Amount owed or left (NGN)', 'Status'],
      sorted.map((r) => { const b = balanceOf(r); return [r.guest_name, r.guest_phone || '', r.unit_number || '', r.type_name || '', r.check_in, r.check_out, r.nights ?? '', sourceLabel(r.source), r.total_kobo != null ? toNaira(r.total_kobo) : '', word[b.kind], b.kobo ? toNaira(b.kobo) : '', r.status] }))
    const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `bookings ${start} to ${addDays(end, -1)}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const field = { ...inp, width: '100%', minHeight: 38, boxSizing: 'border-box' }
  const datesPanel = (
    <>
      <div style={{ padding: '4px 14px 6px' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: ds.gray, marginBottom: 4 }}>Match by</div>
        <Segmented label="Match by" grow items={[['stay', 'Stay dates'], ['booked', 'Date booked']]} value={by} onChange={setBy} />
      </div>
      <Radios name="Dates" tall={phone} items={periods().map(([k, l]) => [k, l])} value={period} onChange={setPeriod} />
      {period === 'custom' && (
        <div style={{ display: 'flex', gap: 8, padding: '8px 14px 6px' }}>
          <label style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 700, color: ds.gray }}>From<input type="date" style={field} value={from} max={to} onChange={(e) => { if (e.target.value) setFrom(e.target.value) }} /></label>
          <label style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 700, color: ds.gray }}>To<input type="date" style={field} value={to} min={from} onChange={(e) => { if (e.target.value) setTo(e.target.value) }} /></label>
        </div>)}
    </>)
  const channelItems = channels.map((c) => [c.key, c.label, `${c.count} · ${money(c.total_kobo)}`])
  const typeItems = [['all', 'All room types'], ...types.map((t) => [t, t])]
  const channelPanel = <Radios name="Booked through" tall={phone} items={channelItems} value={channel} onChange={setChannel} />
  const typePanel = <Radios name="Room type" tall={phone} items={typeItems} value={type} onChange={setType} />
  const payPanel = <Radios name="Payment" tall={phone} items={PAYMENTS} value={pay} onChange={setPay} />
  const groupPanel = <Radios name="Booking group" tall={phone} items={GROUP_FILTERS} value={groupFilter} onChange={setGroupFilter} />
  const byPanel = <Radios name="Group by" tall={phone} items={GROUP_BY} value={mode} onChange={setGroupBy} />

  const channelName = channels.find((c) => c.key === channel)?.label || channel
  const last = addDays(end, -1)
  const dated = (d) => (start.slice(0, 4) === last.slice(0, 4) ? niceDay(d) : `${niceDay(d)} ${d.slice(0, 4)}`)     // a range over New Year says which year
  const dateTag = `${by === 'booked' ? 'Booked' : 'Stays'}: ${dated(start)} to ${dated(last)}`
  const heading = (text) => <div style={{ padding: '10px 14px 2px', fontSize: 12, fontWeight: 700, color: ds.gray }}>{text}</div>
  const cards = summaryOf(status, shown, ended)
  const tapCard = (tap) => { if (tap === 'needs') setNeeds((v) => !v); else setPay((p) => (p === tap ? 'all' : tap)) }
  const statusName = views.find((v) => v[0] === status)?.[1]
  const needsChip = (
    <button type="button" aria-pressed={needs} onClick={() => setNeeds((v) => !v)}
      style={{ flex: 'none', minHeight: phone ? 40 : 34, padding: '0 12px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', border: `1.5px solid ${needs || needsCount ? '#E7B4B4' : ds.border}`, background: needs ? '#FBE4E4' : '#fff', color: needsCount || needs ? '#9B1C1C' : ds.gray, boxShadow: needs ? 'inset 0 0 0 1px #9B1C1C' : 'none' }}>
      Needs you now{rows ? <span style={{ fontWeight: 800 }}>{needsCount}</span> : null}</button>)
  const selectBtn = canAct ? (
    <button type="button" aria-pressed={selectOn} onClick={toggleSelect} style={{ ...outline(selectOn), minHeight: phone ? 40 : 36 }}>
      <CheckSquare size={15} aria-hidden="true" />{selectOn ? 'Done' : 'Select'}</button>) : null

  const cardRow = (
    <div role="group" aria-label="Totals for what is shown" style={{ display: 'flex', gap: phone ? 8 : 12, padding: phone ? '10px 10px 2px' : '14px 14px 4px', overflowX: phone ? 'auto' : 'visible' }}>
      {cards.map(([label, value, kindOf, tone, tap]) => {
        const text = !rows ? '—' : kindOf === 'kobo' ? money(value) : String(value)
        const color = rows && value > 0 && tone === 'bad' ? '#9B1C1C' : rows && value > 0 && tone === 'good' ? '#136B3A' : ds.dark
        const on = (tap === 'needs' && needs) || (tap && tap !== 'needs' && pay === tap)
        const box = { position: 'relative', flex: phone ? 'none' : '1 1 0', width: phone ? 138 : undefined, minWidth: 0, boxSizing: 'border-box', textAlign: 'left', fontFamily: ds.fontDm, background: on ? '#F3F7FE' : '#fff', border: `1px solid ${on ? ds.teal : ds.border}`, borderRadius: 12, padding: phone ? '10px 12px' : '12px 16px' }
        const inner = (<>
          <span style={{ display: 'block', fontSize: phone ? 12.5 : 13, color: ds.gray, whiteSpace: 'nowrap' }}>{label}</span>
          <span style={{ display: 'block', fontSize: phone ? 20 : 24, fontWeight: 800, color, marginTop: 2, whiteSpace: 'nowrap' }}>{text}</span>
          {tap && <span aria-hidden="true" style={{ position: 'absolute', top: 10, right: 12, color: '#98A2B3', fontSize: 18, lineHeight: 1 }}>›</span>}
        </>)
        return tap
          ? <button key={label} type="button" aria-pressed={on} onClick={() => tapCard(tap)} style={{ ...box, cursor: 'pointer' }}>{inner}</button>
          : <div key={label} style={box}>{inner}</div>
      })}
    </div>)

  return (
    <div>
      {cardRow}
      <div style={bar(phone)}>
        <QuietTabs label="Show bookings" items={tabs} value={status} onChange={(k) => { setView(k); setPicked([]) }} phone={phone} />
        {needsChip}
        {!phone && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
            <Drop label="Dates" icon={<CalendarDays size={15} aria-hidden="true" />} active={period !== 'near' || by !== 'stay'} width={300}>{datesPanel}</Drop>
            <Drop label="Channel" active={channel !== 'all'}>{(close) => <Radios name="Booked through" items={channelItems} value={channel} onChange={(v) => { setChannel(v); close() }} />}</Drop>
            <Drop label="Room type" active={type !== 'all'} width={230}>{(close) => <Radios name="Room type" items={typeItems} value={type} onChange={(v) => { setType(v); close() }} />}</Drop>
            <Drop label="Payment" active={pay !== 'all'} width={190}>{(close) => <Radios name="Payment" items={PAYMENTS} value={pay} onChange={(v) => { setPay(v); close() }} />}</Drop>
            <Drop label="Booking group" active={groupFilter !== 'any'} width={210}>{(close) => <Radios name="Booking group" items={GROUP_FILTERS} value={groupFilter} onChange={(v) => { setGroupFilter(v); close() }} />}</Drop>
          </div>)}
      </div>

      <div style={{ ...bar(phone), background: '#FAFBFC' }}>
        {phone && <button type="button" style={{ ...outline(changed), minHeight: 40 }} onClick={() => setSheet(true)}><SlidersHorizontal size={16} aria-hidden="true" />Filters</button>}
        {phone && selectBtn}
        {(!phone || changed) && <>
          <Tag label="dates" onRemove={period !== 'near' || by !== 'stay' ? () => { setBy('stay'); setPeriod('near') } : null}>{dateTag}</Tag>
          {status !== 'all' && <Tag label="status" onRemove={() => setView('all')}>Status: {statusName}</Tag>}
          {needs && <Tag label="needs you now" onRemove={() => setNeeds(false)}>Needs you now</Tag>}
          {channel !== 'all' && <Tag label={channelName} onRemove={() => setChannel('all')}>Channel: {channelName}</Tag>}
          {type !== 'all' && <Tag label={type} onRemove={() => setType('all')}>{type}</Tag>}
          {pay !== 'all' && <Tag label="payment" onRemove={() => setPay('all')}>Payment: {PAYMENTS.find((p) => p[0] === pay)[1]}</Tag>}
          {groupFilter !== 'any' && <Tag label="booking group" onRemove={() => setGroupFilter('any')}>{groupLabel}</Tag>}
          {changed && <button type="button" onClick={clearAll} style={{ border: 0, background: 'none', color: ds.teal, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 12.5, fontWeight: 700, minHeight: 28 }}>Clear all</button>}
        </>}
        {!phone && (
          <span style={{ flexBasis: '100%', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end' }}>
            {selectBtn}
            <Drop label={`Group by: ${modeLabel}`} icon={<Rows3 size={15} aria-hidden="true" />} active={mode !== 'none'} width={210}>{(close) => <Radios name="Group by" items={GROUP_BY} value={mode} onChange={(v) => { setGroupBy(v); close() }} />}</Drop>
            <button type="button" aria-label="Download list" title="Download list" disabled={!shown.length} onClick={download} style={{ ...outline(false), width: 38, padding: 0, justifyContent: 'center', opacity: shown.length ? 1 : .5 }}><Download size={16} aria-hidden="true" /></button>
          </span>)}
      </div>

      {err && <div style={{ padding: '10px 14px' }}><div style={errBox} role="alert">{err}</div></div>}
      {hidden > 0 && (
        <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 14px', borderBottom: `1px solid ${ds.border}`, background: '#FFF7E6', color: '#6B4E00', fontSize: 13.5, fontWeight: 600 }}>
          {hidden} more booking{hidden === 1 ? ' matches' : 's match'} “{q.trim()}” outside these filters.
          <button type="button" onClick={showEverything} style={{ ...outline(false), minHeight: 32 }}>Show {hidden === 1 ? 'it' : 'them'}</button>
        </div>)}
      {rows && rows.length >= 500 && <div role="status" style={{ padding: '8px 14px', color: '#9A4B00', fontSize: 13.5 }}>Only the first 500 bookings are loaded, so these totals are not complete. Choose a shorter period.</div>}

      <ReservationsList sections={sections} rows={sorted} loading={!rows} dir={dir} onSort={() => setDir((d) => (d === 0 ? 1 : d === 1 ? -1 : 0))} canAct={canAct} selecting={selecting} picked={pickedNow} setPicked={setPicked}
        property={property} ended={ended} onOpen={onOpen} onOpenGroup={onOpenGroup} onChanged={() => { setPicked([]); onChanged?.() }}
        empty={q.trim() ? 'No booking in these filters matches your search.' : 'No bookings match these filters.'} onClear={changed || q || status !== 'all' ? () => { clearAll(); setView('all'); onClearSearch?.() } : null} />

      {sheet && (
        <Dialog title="Filters" phone={phone} onClose={() => setSheet(false)}>
          <div style={{ margin: '0 -14px' }}>
            {heading('Dates')}{datesPanel}
            {heading('Channel')}{channelPanel}
            {heading('Room type')}{typePanel}
            {heading('Payment')}{payPanel}
            {heading('Booking group')}{groupPanel}
            {heading('Group by')}{byPanel}
          </div>
          <div style={{ display: 'flex', gap: 8, paddingTop: 12 }}>
            <button type="button" style={{ ...btnP, flex: 1, minHeight: 46, justifyContent: 'center' }} onClick={() => setSheet(false)}>Show {shown.length} booking{shown.length === 1 ? '' : 's'}</button>
            <button type="button" aria-label="Download list" disabled={!shown.length} onClick={download} style={{ ...outline(false), minHeight: 46, width: 46, justifyContent: 'center', padding: 0 }}><Download size={18} aria-hidden="true" /></button>
          </div>
          {changed && <button type="button" onClick={clearAll} style={{ width: '100%', minHeight: 40, marginTop: 6, border: 0, background: 'none', color: ds.teal, fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>Clear all</button>}
        </Dialog>)}
    </div>
  )
}
