/**
 * frontend/src/modules/deliveries/DeliveriesModule.jsx
 * DELIVERY-1 — the Deliveries page (managers and the Inventory Manager).
 *   To schedule  invoices whose goods are still to go and not on a delivery yet (paid, or pay on delivery)
 *   Scheduled    booked deliveries by day, with the driver; late ones flagged
 *   Out          on the road now
 *   Problems     couldn't deliver, late, or delivered with the cash still to collect
 *   Delivered    by date range
 *   Mine         DELIVERY-2: the deliveries this staff member drives (MyDeliveries), shown when they have any
 * DELIVERY-MENU-1: the sections are a tab bar with line icons (same style as the Opsra menu): fixed above the
 *   main menu on phones, one row at the top on computers. A driver who doesn't manage deliveries sees no bar.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Truck, CalendarPlus, CalendarCheck, AlertTriangle, PackageCheck, UserRound, BarChart3, Image as ImageIcon } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, btnDanger, errBox, units, nairaShort, dateTime } from '../inventory/stockUi'
import { niceDate, todayYmd } from '../invoices/invoiceUi'
import { getDeliveries, getMyDeliveries, getLocations, deliveryOut, deliveryCancel, openProof, stockError, isPlanBlocked } from '../../services/inventory.service'
import { ScheduleForm, DeliveredForm, FailedForm } from './DeliveryForms'
import MyDeliveries from './MyDeliveries'
import DeliveryReport from './DeliveryReport'

const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
const dayLabel = (v) => {
  if (!v) return 'No date'
  const t = new Date(); const tm = new Date(); tm.setDate(t.getDate() + 1)
  if (v === ymd(t)) return 'Today'
  if (v === ymd(tm)) return 'Tomorrow'
  return niceDate(v)
}
const badge = (text, bg, color) => (
  <span style={{ padding: '2px 8px', borderRadius: 999, background: bg, color, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>
)
const STATUS = { scheduled: ['Scheduled', '#E4EDFD', '#1D4ED8'], out: ['Out for delivery', '#FFF3E0', '#8A4B00'], failed: ["Couldn't deliver", '#FDECEC', '#9B2C2C'], delivered: ['Delivered', '#EEF9F1', '#1A7A40'] }

export default function DeliveriesModule() {
  const isMobile = useIsMobile()
  const [chosen, setTab] = useState(null)     // null: pick for them (a driver who doesn't manage lands on My deliveries)
  const [locations, setLocations] = useState([])
  const [locationId, setLocationId] = useState('')
  const [driver, setDriver] = useState('')
  const [range, setRange] = useState(() => { const e = new Date(); const s = new Date(); s.setDate(e.getDate() - 6); return { start: ymd(s), end: ymd(e) } })
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [note, setNote] = useState('')
  const [form, setForm] = useState(null)     // {kind: 'schedule'|'edit'|'done'|'fail', row}
  const [busy, setBusy] = useState('')

  const load = useCallback(() => getDeliveries({ ...(locationId ? { location_id: locationId } : {}), start: range.start, end: range.end })
    .then((r) => { setData(r); setErr('') })
    .catch((e) => { if (isPlanBlocked(e)) setBlocked(true); setErr(stockError(e, 'Could not load deliveries. Please refresh.')); setData((x) => x || { waiting: [], scheduled: [], out: [], problems: [], delivered: [], counts: {} }) }),
  [locationId, range])
  useEffect(() => { load() }, [load])
  const [mine, setMine] = useState(null)       // DELIVERY-2
  const loadMine = useCallback(() => getMyDeliveries().then(setMine).catch(() => setMine(null)), [])
  useEffect(() => { loadMine() }, [loadMine])
  const mineCount = mine ? mine.today.length + mine.later.length + mine.done.length : 0
  const tab = chosen || (mineCount && data && !data.can_manage ? 'mine' : 'waiting')
  const changed = async (text) => { setNote(text); await Promise.all([load(), loadMine()]) }
  useEffect(() => { getLocations().then((r) => setLocations((r?.locations || []).filter((l) => l.is_active !== false))).catch(() => setLocations([])) }, [])

  const done = (text) => { setForm(null); setNote(text); load(); loadMine() }
  const quick = async (fn, row, text) => {
    setBusy(row.id); setErr('')
    try { await fn(row.id); setNote(text); await load() } catch (e) { setErr(stockError(e, 'Could not save. Please try again.')) }
    setBusy('')
  }

  const lists = useMemo(() => data || { waiting: [], scheduled: [], out: [], problems: [], delivered: [], counts: {} }, [data])
  const driverNames = useMemo(() => [...new Set([...lists.scheduled, ...lists.out, ...lists.delivered].map((r) => r.driver).filter(Boolean))].sort(), [lists])
  const byDriver = (rows) => (driver ? rows.filter((r) => (driver === '__none' ? !r.driver : r.driver === driver)) : rows)
  const counts = lists.counts || {}
  const canManage = !!data?.can_manage   // SCOPE-1: reps only look

  const TABS = [
    { key: 'mine', label: 'Mine', long: 'My deliveries', Icon: UserRound, n: mine?.today.length || 0, show: mineCount > 0 },
    { key: 'waiting', label: 'To book', long: 'To schedule', Icon: CalendarPlus, n: lists.waiting.length, warn: !!counts.overdue },
    { key: 'scheduled', label: 'Booked', long: 'Scheduled', Icon: CalendarCheck, n: lists.scheduled.length },
    { key: 'out', label: 'Out', long: 'Out now', Icon: Truck, n: lists.out.length },
    { key: 'problems', label: 'Problems', long: 'Problems', Icon: AlertTriangle, n: lists.problems.length, warn: lists.problems.length > 0 },
    { key: 'delivered', label: 'Done', long: 'Delivered', Icon: PackageCheck, n: 0 },
  ].filter((t) => t.show !== false)
  const showBar = !(data && !canManage && mineCount > 0)   // a driver who only drives gets just their list
  const countDot = (t) => (t.n > 0 ? (
    <span style={{ position: 'absolute', top: -4, right: -6, minWidth: 18, height: 18, padding: '0 5px', boxSizing: 'border-box', borderRadius: 999, background: t.warn ? '#C53030' : ds.teal, color: '#fff', fontSize: 11, fontWeight: 700, lineHeight: '18px', textAlign: 'center', border: '2px solid #fff' }}>{t.n > 99 ? '99+' : t.n}</span>
  ) : null)
  const phoneTab = (t) => {
    const on = tab === t.key
    return (
      <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-current={on ? 'page' : undefined} aria-label={`${t.long}${t.n ? `, ${t.n}` : ''}`}
        style={{ flex: 1, minWidth: 0, minHeight: 54, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, fontFamily: ds.fontDm, fontSize: 11.5, fontWeight: on ? 700 : 600, color: on ? ds.tealDark : ds.gray, padding: 0 }}>
        <span style={{ position: 'relative', width: 46, height: 28, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? ds.mint : 'transparent' }}>
          <t.Icon size={21} strokeWidth={on ? 2.2 : 1.8} />{countDot(t)}
        </span>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{t.label}</span>
      </button>
    )
  }
  const deskTab = (t) => {
    const on = tab === t.key
    return (
      <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-current={on ? 'page' : undefined}
        style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, padding: '0 14px', borderRadius: 10, border: 'none', background: on ? ds.mint : 'transparent', color: on ? ds.tealDark : ds.gray, fontFamily: ds.fontDm, fontSize: 14, fontWeight: on ? 700 : 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
        <t.Icon size={19} strokeWidth={on ? 2.2 : 1.8} />{t.long}
        {t.n > 0 && <span style={{ minWidth: 20, height: 20, padding: '0 6px', boxSizing: 'border-box', borderRadius: 999, background: t.warn ? '#FDECEC' : on ? '#fff' : '#EEF0F3', color: t.warn ? '#9B2C2C' : ds.dark, fontSize: 12, fontWeight: 700, lineHeight: '20px', textAlign: 'center' }}>{t.n}</span>}
      </button>
    )
  }
  const tile = (label, value, sub, tone, go) => (
    <button type="button" onClick={go} style={{ ...card, padding: '14px 16px', flex: '1 1 150px', textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm }}>
      <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: tone || ds.dark, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 2 }}>{sub}</div>}
    </button>
  )
  const small = { minHeight: 34, padding: '0 12px', fontSize: 13 }
  const goods = (r) => (r.lines || []).map((l) => `${l.quantity ?? l.units} × ${l.description}`).join(', ')

  const empty = (text) => (
    <div style={{ ...card, textAlign: 'center', color: ds.gray }}><Truck size={26} color={ds.teal} /><p style={{ margin: '8px 0 0' }}>{text}</p></div>
  )

  const waitingCard = (r) => (
    <div key={r.invoice_id} style={{ ...card, display: 'grid', gap: 6, padding: '14px 16px' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <b style={{ flex: 1, minWidth: 180, color: ds.dark }}>{r.number} · {r.customer_name || 'Customer'}</b>
        {r.paid ? badge('Paid', '#EEF9F1', '#1A7A40') : badge(`Collect ${nairaShort(r.balance)}`, '#FFF3E0', '#8A4B00')}
        {r.overdue && badge(`Waiting ${r.days} days`, '#FDECEC', '#9B2C2C')}
      </div>
      <div style={{ color: ds.dark, fontSize: 14 }}>{goods(r)}</div>
      <div style={{ color: ds.gray, fontSize: 13 }}>{[r.address, r.phone, r.location, r.rep_name, niceDate(r.issue_date)].filter(Boolean).join(' · ')}</div>
      {canManage && <div><button type="button" style={{ ...btnP, ...small }} onClick={() => setForm({ kind: 'schedule', row: r })}><CalendarPlus size={15} />Schedule</button></div>}
    </div>
  )

  const tripCard = (r) => {
    const [st, bg, fg] = STATUS[r.status] || ['', '#eee', '#333']
    const open = canManage && ['scheduled', 'out', 'failed'].includes(r.status)
    return (
      <div key={r.id} style={{ ...card, display: 'grid', gap: 6, padding: '14px 16px' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <b style={{ flex: 1, minWidth: 180, color: ds.dark }}>{r.number} · {r.customer_name || 'Customer'}</b>
          {badge(st, bg, fg)}
          {r.late && badge('Late', '#FDECEC', '#9B2C2C')}
          {!r.paid && Number(r.balance) > 0 && badge(`Collect ${nairaShort(r.balance)}`, '#FFF3E0', '#8A4B00')}
        </div>
        <div style={{ color: ds.dark, fontSize: 14 }}>{goods(r)}</div>
        <div style={{ color: ds.gray, fontSize: 13 }}>
          {[r.status === 'delivered' ? `Delivered ${dateTime(r.delivered_at)}` : `${dayLabel(r.scheduled_date)}${r.time_window ? `, ${r.time_window}` : ''}`,
            r.driver ? `Driver: ${r.driver}${r.driver_contact ? ` (${r.driver_contact})` : ''}` : 'No driver yet',
            r.received_by ? `Received by ${r.received_by}` : null].filter(Boolean).join(' · ')}
        </div>
        <div style={{ color: ds.gray, fontSize: 13 }}>{[r.address, r.contact_phone, r.location, r.delivery_fee != null ? `Delivery cost ${nairaShort(r.delivery_fee)}` : null].filter(Boolean).join(' · ')}</div>
        {r.status === 'failed' && r.failed_reason && <div style={{ color: '#9B2C2C', fontSize: 13 }}>Couldn't deliver: {r.failed_reason}{r.attempts > 1 ? ` (${r.attempts} tries)` : ''}</div>}
        {r.awaiting_payment && <div style={{ color: '#8A4B00', fontSize: 13 }}>Delivered, money not recorded yet. Record the payment on the invoice.</div>}
        {r.note && <div style={{ color: ds.gray, fontSize: 13 }}>Note: {r.note}</div>}
        {r.has_proof && <div><button type="button" style={{ ...btnG, ...small }} onClick={() => openProof(r.id, setErr)}><ImageIcon size={15} />See photo</button></div>}
        {open && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
            {r.status === 'scheduled' && <button type="button" style={{ ...btnG, ...small }} disabled={busy === r.id} onClick={() => quick(deliveryOut, r, 'Marked as out for delivery.')}><Truck size={15} />Out for delivery</button>}
            {r.status !== 'failed' && <button type="button" style={{ ...btnP, ...small }} onClick={() => setForm({ kind: 'done', row: r })}><PackageCheck size={15} />Delivered</button>}
            {r.status !== 'failed' && <button type="button" style={{ ...btnG, ...small }} onClick={() => setForm({ kind: 'fail', row: r })}><AlertTriangle size={15} />Couldn't deliver</button>}
            <button type="button" style={{ ...(r.status === 'failed' ? btnP : btnG), ...small }} onClick={() => setForm({ kind: 'edit', row: r })}>{r.status === 'failed' ? 'Reschedule' : 'Change'}</button>
            <button type="button" style={{ ...btnDanger, ...small }} disabled={busy === r.id}
              onClick={() => { if (window.confirm('Cancel this delivery? The goods go back to To schedule.')) quick(deliveryCancel, r, 'Delivery cancelled. The goods are back under To schedule.') }}>Cancel</button>
          </div>
        )}
      </div>
    )
  }

  const grouped = (rows) => {
    const groups = {}
    rows.forEach((r) => { (groups[r.scheduled_date || ''] = groups[r.scheduled_date || ''] || []).push(r) })
    return Object.keys(groups).sort().map((k) => (
      <div key={k || 'none'} style={{ display: 'grid', gap: 10 }}>
        <h2 style={{ margin: '6px 0 0', fontSize: 15, color: k && k < todayYmd() ? '#9B2C2C' : ds.dark }}>{dayLabel(k)} <span style={{ color: ds.gray, fontWeight: 500 }}>· {groups[k].length}</span></h2>
        {groups[k].map(tripCard)}
      </div>
    ))
  }

  const body = () => {
    if (tab === 'report') return <DeliveryReport locationId={locationId} isMobile={isMobile} />   // DELIVERY-3
    if (tab === 'mine') return <MyDeliveries data={mine} isOwner={!!data?.is_owner} onChanged={changed} />
    if (!data) return <p style={{ color: ds.gray }}><Loading list /></p>
    if (tab === 'waiting') return lists.waiting.length ? [
      counts.overdue ? <div key="od" style={{ color: '#C05A00', fontSize: 13.5, fontWeight: 600 }}>{counts.overdue} paid and waiting {data?.overdue_days || 3}+ days</div> : null,
      ...lists.waiting.map(waitingCard)] : empty('Nothing is waiting to be scheduled.')
    if (tab === 'scheduled') { const rows = byDriver(lists.scheduled); return rows.length ? grouped(rows) : empty('No deliveries are booked.') }
    if (tab === 'out') { const rows = byDriver(lists.out); return rows.length ? rows.map(tripCard) : empty('Nothing is out for delivery.') }
    if (tab === 'problems') return lists.problems.length ? lists.problems.map(tripCard) : empty('No problems. Nice.')
    const rows = byDriver(lists.delivered)
    return rows.length ? rows.map(tripCard) : empty('Nothing delivered in these dates.')
  }

  if (blocked) {
    return (
      <div style={{ padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }}>
        <h1 style={{ margin: '0 0 16px', fontSize: 22, color: ds.dark }}>Deliveries</h1>
        <div role="alert" style={errBox}>{err}</div>
      </div>
    )
  }

  return (
    <div style={{ padding: isMobile ? 16 : 28, paddingBottom: isMobile && showBar ? 80 : undefined, fontFamily: ds.fontDm }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: ds.dark, flex: 1 }}>{tab === 'report' ? 'Delivery report' : 'Deliveries'}</h1>
        {showBar && (tab === 'report'
          ? <button type="button" style={btnG} onClick={() => setTab('waiting')}>Back to deliveries</button>
          : <button type="button" style={btnG} onClick={() => setTab('report')}><BarChart3 size={16} />Report</button>)}
      </div>
      {!isMobile && showBar && tab !== 'report' && <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        {tile('To schedule', units(counts.waiting), counts.overdue ? `${counts.overdue} paid and waiting ${data?.overdue_days || 3}+ days` : 'orders with goods to go', counts.overdue ? '#C05A00' : undefined, () => setTab('waiting'))}
        {tile('Today', units(counts.today), 'booked for today', undefined, () => setTab('scheduled'))}
        {tile('Out now', units(lists.out.length), 'on the road', undefined, () => setTab('out'))}
        {tile('Problems', units(lists.problems.length), 'need attention', lists.problems.length ? '#9B2C2C' : undefined, () => setTab('problems'))}
      </div>}
      {showBar && !isMobile && (
        <nav aria-label="Delivery sections" style={{ display: 'flex', gap: 4, marginBottom: 14, padding: 4, background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, flexWrap: 'wrap' }}>
          {TABS.map(deskTab)}
        </nav>
      )}
      {showBar && isMobile && (
        <nav aria-label="Delivery sections" style={{
          position: 'fixed', left: 0, right: 0, bottom: 'calc(69px + env(safe-area-inset-bottom))', zIndex: ds.z.mobileDrawer - 2,
          background: '#fff', borderTop: `1px solid ${ds.border}`, boxShadow: '0 -2px 8px rgba(20,24,31,0.06)', display: 'flex', padding: '4px 2px', boxSizing: 'border-box',
        }}>
          {TABS.map(phoneTab)}
        </nav>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        {locations.length > 1 && (
          <select style={{ ...inp, width: 'auto', minWidth: 170 }} aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        {['scheduled', 'out', 'delivered'].includes(tab) && (
          <select style={{ ...inp, width: 'auto', minWidth: 170 }} aria-label="Driver" value={driver} onChange={(e) => setDriver(e.target.value)}>
            <option value="">All drivers</option>
            <option value="__none">No driver yet</option>
            {driverNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        )}
        {tab === 'delivered' && <>
          <input type="date" aria-label="From" style={{ ...inp, width: 'auto' }} value={range.start} max={range.end} onChange={(e) => e.target.value && setRange((x) => ({ ...x, start: e.target.value }))} />
          <input type="date" aria-label="To" style={{ ...inp, width: 'auto' }} value={range.end} min={range.start} onChange={(e) => e.target.value && setRange((x) => ({ ...x, end: e.target.value }))} />
        </>}
      </div>
      {data?.scope === 'own' && tab !== 'mine' && <p style={{ margin: '0 0 12px', color: ds.gray, fontSize: 13.5 }}>You're seeing deliveries for your own sales. The operations team books and updates them.</p>}
      {err && <div role="alert" style={errBox}>{err}</div>}
      {note && <div role="status" style={{ ...errBox, background: '#EEF9F1', borderColor: '#BFE5CB', color: '#1A7A40', display: 'flex', gap: 10 }}>
        <span style={{ flex: 1 }}>{note}</span><button type="button" onClick={() => setNote('')} style={{ border: 'none', background: 'none', color: '#1A7A40', cursor: 'pointer', fontWeight: 600 }}>Close</button></div>}
      <div style={{ display: 'grid', gap: 10 }}>{body()}</div>

      {form?.kind === 'schedule' && <ScheduleForm row={form.row} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === 'edit' && <ScheduleForm row={form.row} editing onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === 'done' && <DeliveredForm row={form.row} isOwner={!!data?.is_owner} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === 'fail' && <FailedForm row={form.row} onClose={() => setForm(null)} onDone={done} />}
    </div>
  )
}
