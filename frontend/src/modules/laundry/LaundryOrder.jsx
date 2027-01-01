/** LAUNDRY-3: one order. Correct the count, price what had to be seen, move it on, take payment, message the customer. */
import { useEffect, useState } from 'react'
import { ArrowLeft, Check, MessageCircle, Phone, Plus, Undo2 } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundryOrder, saveLaundryItems, setLaundryDiscount, setLaundryPayment, setLaundryStatus, laundryError } from '../../services/laundry.service'
import { choiceText, dayName, naira } from './public/money'
import { moveText, orderNo, pill, speedPill, STATUS, whatsappLink } from './orderText'
import { asText, card, ghost, h1, h2, input, label, MUTED, note, page, primary, sub } from './ui'

const blank = { service_id: '', qty: '1', ironing: true, starch: 'none' }

export default function LaundryOrder({ id, onBack }) {
  const isMobile = useIsMobile()
  const [o, setO] = useState(null)
  const [edit, setEdit] = useState({})          // line id -> { qty, price } as typed
  const [added, setAdded] = useState([])
  const [method, setMethod] = useState('')
  const [off, setOff] = useState({ type: 'amount', value: '', reason: '' })   // LAUNDRY-4: staff discount
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const show = (d) => {
    setO(d); setAdded([])
    setEdit(Object.fromEntries(d.lines.map((l) => [l.id, { qty: String(l.qty), price: l.price === null ? asText(l.unit_total) : '' }])))
  }
  useEffect(() => { getLaundryOrder(id).then(show).catch((e) => setMsg({ ok: false, text: laundryError(e) })) }, [id])

  const run = async (call, done) => {
    setBusy(true); setMsg(null)
    try { show(await call()); if (done) setMsg({ ok: true, text: done }) } catch (e) { setMsg({ ok: false, text: laundryError(e) }) }
    setBusy(false)
  }

  if (!o) {
    return (
      <div style={page(isMobile)}>
        <button type="button" style={ghost} onClick={onBack}><ArrowLeft size={15} />Orders</button>
        {msg ? <div role="alert" style={{ ...note(false), marginTop: 14 }}>{msg.text}</div> : <p style={{ color: MUTED }}>Loading…</p>}
      </div>)
  }

  const closed = o.status === 'delivered' || o.status === 'cancelled'
  const locked = closed || o.payment_status === 'paid'
  const changed = added.length > 0 || o.lines.some((l) => edit[l.id] && (edit[l.id].qty !== String(l.qty) || (l.price === null && edit[l.id].price !== asText(l.unit_total))))
  const payload = () => ({
    lines: o.lines.map((l) => ({ id: l.id, qty: Math.max(0, parseInt(edit[l.id].qty, 10) || 0), ...(l.price === null ? { price: edit[l.id].price } : {}) })),
    added: added.filter((a) => a.service_id).map((a) => ({ ...a, qty: Math.max(1, parseInt(a.qty, 10) || 1) })),
  })
  const save = () => {
    if (o.lines.some((l) => edit[l.id].qty.trim() === '')) return setMsg({ ok: false, text: 'Enter a number for each item. Use 0 to take one off.' })
    return run(() => saveLaundryItems(o.id, payload()), 'Saved. The customer now sees the new total.')
  }
  const move = (to) => {
    if (changed) return setMsg({ ok: false, text: 'Save your changes to the items first.' })
    if (to === 'cancelled' && !window.confirm(`Cancel order ${orderNo(o.number)}?`)) return undefined
    return run(() => setLaundryStatus(o.id, to), '')
  }
  const setLine = (lineId, patch) => setEdit((e) => ({ ...e, [lineId]: { ...e[lineId], ...patch } }))
  const setNew = (i, patch) => setAdded((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const service = (sid) => o.services.find((s) => s.id === sid)
  const row = (k, v, strong) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: strong ? 17 : 14, fontWeight: strong ? 700 : 400, padding: '3px 0' }}><span>{k}</span><span style={{ whiteSpace: 'nowrap' }}>{v}</span></div>

  return (
    <div style={page(isMobile)}>
      <button type="button" style={{ ...ghost, marginBottom: 12 }} onClick={onBack}><ArrowLeft size={15} />Orders</button>
      <h1 style={h1}>{orderNo(o.number)} · {o.customer_name}</h1>
      <p style={sub}>
        <span style={speedPill(o.speed)}>{o.speed[0].toUpperCase() + o.speed.slice(1)}</span>{' '}
        <span style={pill}>{STATUS[o.status]}</span>{' '}
        {o.source !== 'online' && <><span style={pill}>{o.source === 'whatsapp' ? 'WhatsApp order' : 'Phone order'}</span>{' '}</>}
        <span style={{ ...pill, ...(o.payment_status === 'paid' ? {} : { background: '#F1F1F1', color: '#444' }) }}>{o.payment_status === 'paid' ? `Paid · ${o.payment_method}` : 'Not paid'}</span>
      </p>
      {msg && <div role="status" style={note(msg.ok)}>{msg.text}</div>}

      <section style={card}>
        <div style={{ fontSize: 14, lineHeight: 1.7 }}>
          {o.pickup_date && <div>Pickup: <strong>{[dayName(o.pickup_date), o.pickup_slot].filter(Boolean).join(', ')}</strong>{o.ready_by ? ` · due back ${dayName(o.ready_by)}` : ''}</div>}
          {o.visit_date && <div>Furniture visit: <strong>{[dayName(o.visit_date), o.visit_slot].filter(Boolean).join(', ')}</strong></div>}
          <div>{o.address}{o.area_name ? ` · ${o.area_name}` : ''}</div>
          <div>+{o.customer_phone}</div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <a style={{ ...primary, minHeight: 40, padding: '0 18px', fontSize: 14, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }} href={whatsappLink(o)} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} />Send on WhatsApp</a>
          <a style={{ ...ghost, textDecoration: 'none' }} href={`tel:+${o.customer_phone}`}><Phone size={15} />Call</a>
        </div>
        {o.wa_sent?.length > 0 && <div style={{ fontSize: 13, color: MUTED, marginTop: 10 }}>Sent automatically: {o.wa_sent.map((k) => (k === 'received' ? 'Order received' : k === 'picked_up' ? 'Items counted' : STATUS[k])).join(', ')}</div>}
      </section>

      <section style={card}>
        <h2 style={h2}>Items ({o.pieces})</h2>
        {!locked && <p style={{ ...sub, margin: '0 0 10px' }}>{o.visit_only ? 'Enter the price of each item after you see it. 0 takes an item off.' : 'Count what you received. Change a number if it differs; 0 takes the item off.'}</p>}
        {o.lines.map((l) => (
          <div key={l.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid #EDF4F3' }}>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <strong style={{ fontSize: 14 }}>{l.name}</strong>
              <div style={{ fontSize: 12.5, color: MUTED }}>{[choiceText(l), l.note, l.price !== null ? `${naira(l.unit_total)} each` : null].filter(Boolean).join(' · ')}</div>
            </div>
            {locked ? <span style={{ fontSize: 14 }}>× {l.qty}</span> : (
              <input aria-label={`How many ${l.name}`} style={{ ...input, width: 72, textAlign: 'center' }} inputMode="numeric" value={edit[l.id]?.qty ?? ''} onChange={(e) => setLine(l.id, { qty: e.target.value.replace(/\D/g, '') })} />)}
            {l.price === null && !locked && (
              <input aria-label={`Price of one ${l.name}`} style={{ ...input, width: 130 }} inputMode="decimal" placeholder="Price each (₦)" value={edit[l.id]?.price ?? ''} onChange={(e) => setLine(l.id, { price: e.target.value })} />)}
            <strong style={{ fontSize: 14, minWidth: 80, textAlign: 'right' }}>{l.line_total === null ? 'To price' : naira(l.line_total)}</strong>
          </div>))}

        {added.map((a, i) => {
          const s = service(a.service_id)
          return (
            <div key={i} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid #EDF4F3' }}>
              <label style={{ flex: '1 1 200px' }}><span style={label}>Item</span>
                <select style={input} value={a.service_id} onChange={(e) => setNew(i, { service_id: e.target.value, ironing: true, starch: 'none' })}>
                  <option value="">Choose</option>
                  {o.services.filter((x) => !o.lines.some((l) => l.service_id === x.id) && !added.some((y, j) => j !== i && y.service_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.price === null ? '' : ` · ${naira(x.price)}`}</option>)}
                </select></label>
              <label style={{ width: 80 }}><span style={label}>How many</span><input style={input} inputMode="numeric" value={a.qty} onChange={(e) => setNew(i, { qty: e.target.value.replace(/\D/g, '') })} /></label>
              {s && s.no_iron_less !== null && (
                <label><span style={label}>Ironing</span><select style={input} value={a.ironing ? 'yes' : 'no'} onChange={(e) => setNew(i, { ironing: e.target.value === 'yes' })}><option value="yes">Iron</option><option value="no">No ironing</option></select></label>)}
              {s && (s.light_starch !== null || s.heavy_starch !== null) && (
                <label><span style={label}>Starch</span><select style={input} value={a.starch} onChange={(e) => setNew(i, { starch: e.target.value })}>
                  <option value="none">None</option>{s.light_starch !== null && <option value="light">Light</option>}{s.heavy_starch !== null && <option value="heavy">Heavy</option>}
                </select></label>)}
              <button type="button" style={{ ...ghost, alignSelf: 'end' }} onClick={() => setAdded((x) => x.filter((_, j) => j !== i))}>Remove</button>
            </div>)
        })}
        {!locked && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
            <button type="button" style={ghost} onClick={() => setAdded((a) => [...a, { ...blank }])}><Plus size={15} />Add item</button>
            {changed && <button type="button" style={{ ...primary, minHeight: 40 }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save items'}</button>}
          </div>)}

        <div style={{ borderTop: '1px solid #DCEBE8', marginTop: 12, paddingTop: 10 }}>
          {row('Items', naira(o.items_total))}
          {Number(o.discount) > 0 && row(`Discount${o.discount_label ? `: ${o.discount_label}` : ''}`, `− ${naira(o.discount)}`)}
          {Number(o.staff_discount) > 0 && row(`Staff discount: ${o.staff_discount_reason || ''}`, `− ${naira(o.staff_discount)}`)}
          {Number(o.speed_fee) > 0 && row('Service speed fee', naira(o.speed_fee))}
          {Number(o.visit_fee) > 0 && row('Visit fee', naira(o.visit_fee))}
          {Number(o.delivery_fee) > 0 && o.delivery_fee_to === 'laundry' && row('Pickup and delivery', naira(o.delivery_fee))}
          {row('Total', o.lines.length ? `${naira(o.total)}${o.has_quote ? ' + quote' : ''}` : 'Not counted yet', true)}
          {Number(o.delivery_fee) > 0 && o.delivery_fee_to === 'rider' && <div style={{ fontSize: 13, color: MUTED }}>Delivery fee {naira(o.delivery_fee)} is paid to the rider and is not part of your total.</div>}
        </div>
      </section>

      {o.status !== 'cancelled' && o.payment_status !== 'paid' && (
        <section style={card}>
          <h2 style={h2}>Staff discount</h2>
          <p style={{ ...sub, margin: '0 0 10px' }}>Taken off the items only. The customer sees the amount on their order page.</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
            <label style={{ width: 140 }}><span style={label}>Kind</span>
              <select style={input} value={off.type} onChange={(e) => setOff({ ...off, type: e.target.value })}><option value="amount">Amount (₦)</option><option value="percent">Percent (%)</option></select></label>
            <label style={{ width: 110 }}><span style={label}>How much</span>
              <input style={input} inputMode="decimal" value={off.value} onChange={(e) => setOff({ ...off, value: e.target.value.replace(/[^\d.]/g, '') })} /></label>
            <label style={{ flex: '1 1 200px' }}><span style={label}>Reason (required)</span>
              <input style={input} maxLength={200} value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })} /></label>
            <button type="button" style={{ ...primary, minHeight: 40 }} disabled={busy || changed || !off.value} onClick={() => run(() => setLaundryDiscount(o.id, off), 'Discount applied.')}>Apply discount</button>
            {o.staff_discount_type && <button type="button" style={ghost} disabled={busy || changed} onClick={() => run(() => setLaundryDiscount(o.id, { type: null }), 'Discount removed.')}>Remove</button>}
          </div>
        </section>)}

      {o.status !== 'cancelled' && (
        <section style={card}>
          <h2 style={h2}>Payment</h2>
          {o.payment_status === 'paid' ? (
            <>
              <p style={{ ...sub, margin: '0 0 10px' }}>{naira(o.amount_paid)} received by {o.payment_method}.</p>
              <button type="button" style={ghost} disabled={busy} onClick={() => window.confirm('Undo this payment?') && run(() => setLaundryPayment(o.id, false, null), 'Payment undone.')}><Undo2 size={15} />Undo payment</button>
            </>
          ) : o.has_quote ? <p style={{ ...sub, margin: 0 }}>{o.lines.length ? 'Give every item a price first.' : 'Count the items first.'}</p> : (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
              <label style={{ minWidth: 180 }}><span style={label}>How did they pay?</span>
                <select style={input} value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="">Choose</option>{o.methods.map((m) => <option key={m} value={m}>{m}</option>)}
                </select></label>
              <button type="button" style={{ ...primary, minHeight: 40, opacity: method ? 1 : 0.5 }} disabled={busy || !method || changed} onClick={() => run(() => setLaundryPayment(o.id, true, method), 'Marked as paid.')}>Mark {naira(o.total)} paid</button>
            </div>)}
        </section>)}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {o.next_status && <button type="button" style={{ ...primary, display: 'inline-flex', alignItems: 'center', gap: 8 }} disabled={busy} onClick={() => move(o.next_status)}><Check size={17} />{moveText(o.next_status, o.visit_only)}</button>}
        {o.status === 'ready' && !o.visit_only && <button type="button" style={ghost} disabled={busy} onClick={() => move('delivered')}>Customer collected it</button>}
        {o.previous_status && <button type="button" style={ghost} disabled={busy} onClick={() => move(o.previous_status)}><Undo2 size={15} />Back to {STATUS[o.previous_status]}</button>}
        {!closed && <button type="button" style={{ ...ghost, border: '1px solid #E3B4B4', color: '#8F1D18' }} disabled={busy} onClick={() => move('cancelled')}>Cancel order</button>}
      </div>
    </div>
  )
}
