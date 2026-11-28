/**
 * frontend/src/modules/deliveries/MyDeliveries.jsx
 * DELIVERY-2 — "My deliveries": the phone view for the staff member driving.
 * Today (due today, overdue or already out), Later, and Done today. Big buttons: Call, Map, Start, Delivered,
 * Couldn't deliver. Delivered takes an optional photo and the receiver's name (DeliveredForm).
 */
import { useState } from 'react'
import { Phone, MapPin, Truck, PackageCheck, AlertTriangle, Image as ImageIcon } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, nairaShort, dateTime } from '../inventory/stockUi'
import { niceDate } from '../invoices/invoiceUi'
import { deliveryOut, openProof, stockError } from '../../services/inventory.service'
import { DeliveredForm, FailedForm } from './DeliveryForms'

const big = { minHeight: 44, padding: '0 14px', fontSize: 14.5, flex: '1 1 130px', justifyContent: 'center', textDecoration: 'none', boxSizing: 'border-box' }
const pill = (text, bg, color) => (
  <span style={{ padding: '2px 8px', borderRadius: 999, background: bg, color, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>
)
const telOf = (p) => String(p || '').replace(/[^\d+]/g, '')
const mapOf = (a) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`

export default function MyDeliveries({ data, isOwner, onChanged }) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [form, setForm] = useState(null)

  const start = async (r) => {
    setBusy(r.id); setErr('')
    try { await deliveryOut(r.id); await onChanged('Started. Good trip.') } catch (e) { setErr(stockError(e, 'Could not save. Please try again.')) }
    setBusy('')
  }
  const done = async (text) => { setForm(null); await onChanged(text) }

  const tripCard = (r, later) => {
    const phone = r.contact_phone
    const collect = !r.paid && Number(r.balance) > 0
    return (
      <div key={r.id} style={{ ...card, display: 'grid', gap: 8, padding: '14px 16px' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <b style={{ flex: 1, minWidth: 160, color: ds.dark, fontSize: 16 }}>{r.customer_name || 'Customer'}</b>
          {r.status === 'out' && pill('On the way', '#FFF3E0', '#8A4B00')}
          {r.status === 'delivered' && pill('Delivered', '#EEF9F1', '#1A7A40')}
          {r.late && pill('Late', '#FDECEC', '#9B2C2C')}
        </div>
        {collect && r.status !== 'delivered' && (
          <div style={{ background: '#FFF3E0', color: '#8A4B00', borderRadius: 10, padding: '8px 12px', fontWeight: 700 }}>Collect {nairaShort(r.balance)}</div>
        )}
        <div style={{ color: ds.dark, fontSize: 14.5 }}>{(r.lines || []).map((l) => `${l.quantity} × ${l.description}`).join(', ')}</div>
        <div style={{ color: ds.gray, fontSize: 13.5 }}>
          {[r.status === 'delivered' ? `Delivered ${dateTime(r.delivered_at)}` : `${later ? niceDate(r.scheduled_date) : 'Today'}${r.time_window ? `, ${r.time_window}` : ''}`,
            r.number, r.location ? `From ${r.location}` : null].filter(Boolean).join(' · ')}
        </div>
        {r.address && <div style={{ color: ds.dark, fontSize: 14 }}>{r.address}</div>}
        {r.note && <div style={{ color: ds.gray, fontSize: 13.5 }}>Note: {r.note}</div>}
        {r.status === 'delivered' && r.received_by && <div style={{ color: ds.gray, fontSize: 13.5 }}>Received by {r.received_by}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
          {phone && r.status !== 'delivered' && <a href={`tel:${telOf(phone)}`} style={{ ...btnG, ...big }}><Phone size={16} />Call</a>}
          {r.address && r.status !== 'delivered' && <a href={mapOf(r.address)} target="_blank" rel="noreferrer" style={{ ...btnG, ...big }}><MapPin size={16} />Map</a>}
          {r.status === 'scheduled' && !later && <button type="button" style={{ ...btnG, ...big }} disabled={busy === r.id} onClick={() => start(r)}><Truck size={16} />{busy === r.id ? 'Saving…' : 'Start'}</button>}
          {['scheduled', 'out'].includes(r.status) && !later && <button type="button" style={{ ...btnP, ...big }} onClick={() => setForm({ kind: 'done', row: r })}><PackageCheck size={16} />Delivered</button>}
          {['scheduled', 'out'].includes(r.status) && !later && <button type="button" style={{ ...btnG, ...big }} onClick={() => setForm({ kind: 'fail', row: r })}><AlertTriangle size={16} />Couldn't deliver</button>}
          {r.has_proof && <button type="button" style={{ ...btnG, ...big }} onClick={() => openProof(r.id, setErr)}><ImageIcon size={16} />See photo</button>}
        </div>
      </div>
    )
  }

  const section = (title, rows, later) => rows.length > 0 && (
    <div style={{ display: 'grid', gap: 10 }}>
      <h2 style={{ margin: '6px 0 0', fontSize: 15, color: ds.dark }}>{title} <span style={{ color: ds.gray, fontWeight: 500 }}>· {rows.length}</span></h2>
      {rows.map((r) => tripCard(r, later))}
    </div>
  )

  const mine = data || { today: [], later: [], done: [] }
  const none = !mine.today.length && !mine.later.length && !mine.done.length
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && <div role="alert" style={{ background: '#FDECEC', border: '1px solid #F5C2C2', color: '#9B2C2C', borderRadius: 10, padding: '10px 14px' }}>{err}</div>}
      {none && (
        <div style={{ ...card, textAlign: 'center', color: ds.gray }}><Truck size={26} color={ds.teal} /><p style={{ margin: '8px 0 0' }}>No deliveries assigned to you right now.</p></div>
      )}
      {section('Today', mine.today, false)}
      {section('Coming up', mine.later, true)}
      {section('Done today', mine.done, false)}
      {form?.kind === 'done' && <DeliveredForm row={form.row} isOwner={isOwner} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === 'fail' && <FailedForm row={form.row} onClose={() => setForm(null)} onDone={done} />}
    </div>
  )
}
