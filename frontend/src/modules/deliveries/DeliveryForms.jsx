/**
 * frontend/src/modules/deliveries/DeliveryForms.jsx
 * DELIVERY-1 — the pop-ups on the Deliveries page: Schedule (or edit) a delivery, Mark delivered, Couldn't deliver.
 * A driver is one of the staff or an outside company / rider (name and phone).
 */
import { useEffect, useState } from 'react'
import { CalendarPlus, CheckCircle2, AlertTriangle, Camera } from 'lucide-react'
import { ds } from '../../utils/ds'
import StockModal from '../inventory/StockModal'
import { inp, lab, btnP, btnG, disabled, errBox, units, nairaShort } from '../inventory/stockUi'
import { todayYmd } from '../invoices/invoiceUi'
import {
  getDrivers, scheduleDelivery, updateDelivery, deliveryDone, deliveryFailed, askToDeliver, uploadProof, stockError, stockErrorCode,
} from '../../services/inventory.service'

const WINDOWS = ['Morning (8am–12pm)', 'Afternoon (12pm–4pm)', 'Evening (4pm–8pm)']

const field = (id, label, input) => (
  <div style={{ flex: '1 1 220px' }}><label style={lab} htmlFor={id}>{label}</label>{input}</div>
)

/** row: a waiting invoice (new delivery) or an open delivery (edit). */
export function ScheduleForm({ row, editing, onClose, onDone }) {
  const [drivers, setDrivers] = useState([])
  const [qty, setQty] = useState(() => Object.fromEntries((row.lines || []).map((l) => [l.item_id, String(l.units)])))
  const [f, setF] = useState(() => ({
    scheduled_date: editing ? (row.status === 'failed' ? todayYmd() : row.scheduled_date || todayYmd()) : todayYmd(),
    time_window: row.time_window || '',
    kind: editing && !row.driver_user_id && row.driver_name ? 'outside' : 'staff',
    driver_user_id: row.driver_user_id || '',
    driver_name: row.driver_name || '',
    driver_phone: row.driver_phone || '',
    delivery_fee: row.delivery_fee != null ? String(row.delivery_fee) : '',
    address: row.address || '',
    contact_phone: editing ? row.contact_phone || '' : row.phone || '',
    note: editing ? row.note || '' : '',
  }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { getDrivers().then((r) => setDrivers(r?.items || [])).catch(() => setDrivers([])) }, [])
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))

  const lines = editing ? [] : (row.lines || []).map((l) => ({ item_id: l.item_id, quantity: Number(qty[l.item_id] || 0) }))
  const over = !editing && (row.lines || []).some((l) => Number(qty[l.item_id] || 0) > l.units)
  const none = !editing && !lines.some((l) => l.quantity > 0)
  const noDriver = f.kind === 'outside' ? !f.driver_name.trim() : false
  const bad = !f.scheduled_date || over || none || noDriver || (f.delivery_fee && !/^\d+(\.\d{1,2})?$/.test(f.delivery_fee))

  const save = async () => {
    setBusy(true); setErr('')
    const body = {
      scheduled_date: f.scheduled_date, time_window: f.time_window || null,
      driver_user_id: f.kind === 'staff' ? f.driver_user_id || null : null,
      driver_name: f.kind === 'outside' ? f.driver_name.trim() : null,
      driver_phone: f.kind === 'outside' ? f.driver_phone.trim() || null : null,
      delivery_fee: f.delivery_fee === '' ? null : f.delivery_fee,
      address: f.address.trim() || null, contact_phone: f.contact_phone.trim() || null, note: f.note.trim() || null,
    }
    try {
      if (editing) await updateDelivery(row.id, body)
      else await scheduleDelivery({ ...body, invoice_id: row.invoice_id, lines: lines.filter((l) => l.quantity > 0) })
      onDone(editing ? 'Delivery updated.' : `Delivery booked for ${row.customer_name || 'the customer'}.`)
    } catch (e) { setErr(stockError(e, 'Could not save. Please try again.')); setBusy(false) }
  }

  return (
    <StockModal title={`${editing ? (row.status === 'failed' ? 'Reschedule' : 'Change delivery') : 'Schedule delivery'} · ${row.number || ''} ${row.customer_name || ''}`}
      icon={CalendarPlus} onClose={onClose} busy={busy} width={660}
      footer={<>
        <button type="button" style={btnG} onClick={onClose} disabled={busy}>Close</button>
        <button type="button" style={disabled(btnP, busy || bad)} disabled={busy || bad} onClick={save}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Schedule delivery'}</button>
      </>}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {!editing && !row.paid && Number(row.balance) > 0 && (
        <p style={{ margin: '0 0 12px', color: '#C05A00', fontWeight: 600, fontSize: 14 }}>Not paid yet: the driver collects {nairaShort(row.balance)} on delivery.</p>
      )}
      {!editing && (
        <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
          <span style={lab}>What goes on this delivery</span>
          {(row.lines || []).map((l) => (
            <div key={l.item_id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ flex: '1 1 220px', color: ds.dark, fontSize: 14 }}>{l.description}<span style={{ color: ds.gray }}>{l.location ? ` · ${l.location}` : ''}</span></span>
              <span style={{ color: ds.gray, fontSize: 13 }}>{units(l.units)} waiting</span>
              <input aria-label={`Units of ${l.description}`} style={{ ...inp, width: 90 }} inputMode="numeric" maxLength={7}
                value={qty[l.item_id] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [l.item_id]: e.target.value.replace(/\D/g, '') }))} />
            </div>
          ))}
          {over && <p role="alert" style={{ color: ds.red, fontSize: 13, margin: 0 }}>A number is more than what's waiting.</p>}
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        {field('dv-date', 'Delivery date', <input id="dv-date" type="date" style={inp} min={todayYmd()} value={f.scheduled_date} onChange={set('scheduled_date')} />)}
        {field('dv-window', 'Time', (
          <select id="dv-window" style={inp} value={f.time_window} onChange={set('time_window')}>
            <option value="">Any time</option>
            {WINDOWS.map((w) => <option key={w} value={w}>{w}</option>)}
            {f.time_window && !WINDOWS.includes(f.time_window) && <option value={f.time_window}>{f.time_window}</option>}
          </select>))}
      </div>
      <div style={{ marginBottom: 12 }}>
        <span style={lab}>Driver</span>
        <div role="radiogroup" aria-label="Driver" style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          {[['staff', 'One of the staff'], ['outside', 'Outside company or rider']].map(([k, t]) => (
            <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => setF((x) => ({ ...x, kind: k }))}
              style={{ ...btnG, minHeight: 38, borderColor: f.kind === k ? ds.teal : ds.border, background: f.kind === k ? ds.mint : '#fff', color: ds.dark }}>{t}</button>
          ))}
        </div>
        {f.kind === 'staff' ? (
          <select aria-label="Staff driver" style={inp} value={f.driver_user_id} onChange={set('driver_user_id')}>
            <option value="">Not chosen yet</option>
            {drivers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        ) : (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {field('dv-dname', 'Company or rider name', <input id="dv-dname" style={inp} maxLength={120} value={f.driver_name} onChange={set('driver_name')} placeholder="e.g. GIG Logistics, Musa" />)}
            {field('dv-dphone', 'Their phone', <input id="dv-dphone" style={inp} maxLength={30} inputMode="tel" value={f.driver_phone} onChange={set('driver_phone')} />)}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        {field('dv-addr', 'Delivery address', <input id="dv-addr" style={inp} maxLength={500} value={f.address} onChange={set('address')} />)}
        {field('dv-phone', 'Customer phone', <input id="dv-phone" style={inp} maxLength={30} inputMode="tel" value={f.contact_phone} onChange={set('contact_phone')} />)}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {field('dv-fee', 'Delivery cost (optional, ₦)', <input id="dv-fee" style={inp} inputMode="decimal" maxLength={12} value={f.delivery_fee} onChange={(e) => setF((x) => ({ ...x, delivery_fee: e.target.value.replace(/[^\d.]/g, '') }))} />)}
        {field('dv-note', 'Note (optional)', <input id="dv-note" style={inp} maxLength={500} value={f.note} onChange={set('note')} placeholder="e.g. call before arriving" />)}
      </div>
    </StockModal>
  )
}

export function DeliveredForm({ row, isOwner, onClose, onDone }) {
  const [received, setReceived] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [needsOk, setNeedsOk] = useState(false)
  const [photo, setPhoto] = useState(null)       // DELIVERY-2: proof of delivery
  const [sent, setSent] = useState(false)        // the photo is saved; don't send it twice on a retry
  const save = async () => {
    setBusy('save'); setErr('')
    if (photo && !sent) {
      try { await uploadProof(row.id, photo); setSent(true) }
      catch (e) { setErr(stockError(e, 'The photo did not upload. Try again, or remove it.')); setBusy(''); return }
    }
    try {
      await deliveryDone(row.id, { received_by: received.trim() || null, note: note.trim() || null })
      onDone(row.paid ? 'Marked delivered. The goods are off the count.'
        : `Marked delivered. ${nairaShort(row.balance)} is still to collect; the goods come off the count once the invoice is paid.`)
    } catch (e) {
      setNeedsOk(stockErrorCode(e) === 'NEEDS_APPROVAL' && row.paid && !isOwner)
      setErr(stockError(e, 'Could not save. Please try again.')); setBusy('')
    }
  }
  const ask = async () => {
    setBusy('ask'); setErr('')
    try {
      await askToDeliver(row.invoice_id, { lines: (row.lines || []).map((l) => ({ item_id: l.item_id, quantity: l.quantity })), note: null })
      onDone('Sent to the owner for approval. Mark it delivered once it is approved.')
    } catch (e) { setErr(stockError(e, 'Could not send. Please try again.')); setBusy('') }
  }
  return (
    <StockModal title={`Delivered · ${row.number || ''} ${row.customer_name || ''}`} icon={CheckCircle2} onClose={onClose} busy={!!busy} width={560}
      footer={<>
        <button type="button" style={btnG} onClick={onClose} disabled={!!busy}>Close</button>
        {needsOk && <button type="button" style={disabled(btnG, !!busy)} disabled={!!busy} onClick={ask}>{busy === 'ask' ? 'Sending…' : 'Ask the owner to approve'}</button>}
        <button type="button" style={disabled(btnP, !!busy)} disabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Mark delivered'}</button>
      </>}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {!row.paid && Number(row.balance) > 0 && (
        <p style={{ margin: '0 0 12px', color: '#C05A00', fontWeight: 600, fontSize: 14 }}>Collect {nairaShort(row.balance)}. Record the payment on the invoice once the money is in.</p>
      )}
      <p style={{ margin: '0 0 12px', color: ds.gray, fontSize: 14 }}>{(row.lines || []).map((l) => `${l.quantity} × ${l.description}`).join(', ')}</p>
      <div style={{ display: 'grid', gap: 12 }}>
        {field('dd-rec', 'Received by (optional)', <input id="dd-rec" style={inp} maxLength={120} value={received} onChange={(e) => setReceived(e.target.value)} placeholder="Who took the goods" />)}
        {field('dd-note', 'Note (optional)', <input id="dd-note" style={inp} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />)}
        <div>
          <label style={lab} htmlFor="dd-photo">Photo of the delivery (optional)</label>
          <label htmlFor="dd-photo" style={{ ...btnG, display: 'inline-flex', alignItems: 'center', gap: 8, cursor: busy ? 'default' : 'pointer' }}>
            <Camera size={16} />{photo ? 'Change photo' : 'Take or choose a photo'}
          </label>
          <input id="dd-photo" type="file" accept="image/*" capture="environment" disabled={!!busy} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) { setPhoto(f); setSent(false) } }} />
          {photo && <div style={{ marginTop: 6, fontSize: 13, color: ds.gray }}>{photo.name} {sent ? '(saved)' : ''}
            {!sent && <button type="button" onClick={() => setPhoto(null)} style={{ marginLeft: 8, border: 'none', background: 'none', color: ds.teal, cursor: 'pointer', fontWeight: 600 }}>Remove</button>}</div>}
          {photo && photo.size > 8 * 1024 * 1024 && <div role="alert" style={{ marginTop: 6, fontSize: 13, color: '#9B2C2C' }}>This photo is over 8 MB. Choose a smaller one.</div>}
        </div>
      </div>
    </StockModal>
  )
}

const FAIL_REASONS = ['Customer not reachable', 'Customer not available', 'Wrong or incomplete address', 'Customer refused delivery', 'Vehicle or driver problem']

export function FailedForm({ row, onClose, onDone }) {
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const reason = pick === 'other' ? other.trim() : pick
  const save = async () => {
    setBusy(true); setErr('')
    try { await deliveryFailed(row.id, reason); onDone('Saved. It is under Problems, ready to reschedule.') }
    catch (e) { setErr(stockError(e, 'Could not save. Please try again.')); setBusy(false) }
  }
  return (
    <StockModal title={`Couldn't deliver · ${row.number || ''} ${row.customer_name || ''}`} icon={AlertTriangle} onClose={onClose} busy={busy} width={520}
      footer={<>
        <button type="button" style={btnG} onClick={onClose} disabled={busy}>Close</button>
        <button type="button" style={disabled(btnP, busy || !reason)} disabled={busy || !reason} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <p style={{ margin: '0 0 12px', color: ds.gray, fontSize: 14 }}>The goods stay held for the customer. You can give it a new date afterwards.</p>
      <label style={lab} htmlFor="df-why">Why?</label>
      <select id="df-why" style={inp} value={pick} onChange={(e) => setPick(e.target.value)}>
        <option value="">Choose a reason</option>
        {FAIL_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
        <option value="other">Something else</option>
      </select>
      {pick === 'other' && <input aria-label="Reason" style={{ ...inp, marginTop: 10 }} maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} />}
    </StockModal>
  )
}
