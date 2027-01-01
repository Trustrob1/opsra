/**
 * frontend/src/pages/LaundryOrderPage.jsx
 * LAUNDRY-2 - /wash/order/<token>: the customer's order, with a progress bar and step timeline. No login; the long
 * token is the key. It loads again when the customer comes back to the tab.
 */
import { useCallback, useEffect, useState } from 'react'
import { getLaundryOrder, publicError } from '../services/laundryPublic.service'
import { Brand, Contact, Icon, Shell } from '../modules/laundry/public/parts'
import { choiceText, dayName, naira } from '../modules/laundry/public/money'

const STEP_OF = { new: 0, picked_up: 1, washing: 2, ready: 3, out: 3, delivered: 4 }

export default function LaundryOrderPage({ token }) {
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState('')
  const load = useCallback(() => getLaundryOrder(token).then((d) => { setData(d); setFailed('') })
    .catch((e) => setFailed(e?.response?.status === 404 ? 'We could not find that order.' : publicError(e, 'Could not load your order. Check your connection and try again.'))), [token])
  useEffect(() => {
    load()
    const seen = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [load])

  const [copied, setCopied] = useState(false)

  if (!data) return <Shell title="Your order"><div className="wash-empty">{failed || 'Loading…'}</div></Shell>
  const { order: o, lines, events } = data
  const number = `L-${String(o.number).padStart(4, '0')}`
  const visitOnly = !o.pickup_date
  const at = (status) => {
    const e = events.find((x) => x.status === status)
    return e?.at ? new Date(e.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : ''
  }
  const when = (date, slot) => [dayName(date), slot].filter(Boolean).join(', ')
  const steps = visitOnly
    ? [['check', 'Order received', at('new')], ['sofa', 'We visit and give the price', when(o.visit_date, o.visit_slot)], ['washer', 'Cleaning', ''], ['box', 'Done', at('delivered')]]
    : [['check', 'Order received', at('new')], ['bag', 'Picked up and counted', at('picked_up') || when(o.pickup_date, o.pickup_slot)], ['washer', 'Washing and ironing', at('washing')],
      o.status === 'out' ? ['truck', 'Out for delivery', at('out')] : ['box', 'Ready for delivery', at('ready')], ['truck', 'Delivered', at('delivered') || dayName(o.ready_by)]]
  const now = Math.min(STEP_OF[o.status] ?? 0, steps.length - 1)
  const done = o.status === 'delivered' ? steps.length - 1 : now
  const title = o.status === 'cancelled' ? 'This order was cancelled.'
    : o.status === 'new' ? (visitOnly ? `Order placed. We visit ${dayName(o.visit_date)}.` : `Order placed. We pick up ${dayName(o.pickup_date)}.`)
      : o.status === 'delivered' ? (visitOnly ? 'Your cleaning is done.' : 'Delivered. Thank you.') : `${steps[done][1]}.`
  // a phone order saved for pickup only has no items until they are counted
  const counted = lines.length > 0
  const total = counted ? `${naira(o.total)}${o.has_quote ? ' + quote' : ''}` : 'After we count'
  const row = (label, value, small) => <div className="wash-row"><div><span>{label}</span>{small && <small>{small}</small>}</div><span>{value}</span></div>

  const off = Number(o.discount || 0) + Number(o.staff_discount || 0)
  const bank = o.status === 'cancelled' ? null : data.bank
  const payNow = bank && !o.has_quote && (o.pay_when === 'order' || (o.pay_when === 'count' && o.status !== 'new')
    || (o.pay_when === 'delivery' && ['ready', 'out', 'delivered'].includes(o.status)))
  const copy = () => navigator.clipboard?.writeText(bank.account_number).then(() => setCopied(true)).catch(() => {})
  const orderAgain = () => {
    try { window.sessionStorage.setItem(`wash:${data.slug}`, JSON.stringify({ reorder: lines })) } catch { /* private tab: the booking page opens empty */ }
    window.location.assign(`/wash/${data.slug}`)
  }

  return (
    <Shell title={`${number} · ${data.name}`}>
      <header className="wash-head tall"><Brand name={data.name} /><h1>{title}</h1>
        <p>{[`Order ${number}`, o.speed !== 'regular' ? o.speed[0].toUpperCase() + o.speed.slice(1) : '', visitOnly ? o.visit_slot : o.pickup_slot].filter(Boolean).join(' · ')}</p></header>
      <main className="wash-main over">
        {payNow && (
          <section className="wash-card">
            <div className="wash-row total"><span>Total to pay</span><span>{total}</span></div>
            <div className="wash-rule" />
            <h2 className="wash-title"><Icon name="card" />Pay by bank transfer</h2>
            {row('Bank', bank.bank)}
            {row('Account name', bank.account_name)}
            <div className="wash-row" style={{ alignItems: 'center' }}>
              <div><small>Account number</small><b className="wash-account">{bank.account_number}</b></div>
              <button type="button" className="wash-small" onClick={copy}><Icon name="copy" />{copied ? 'Copied' : 'Copy'}</button>
            </div>
            <div className="wash-note"><span>Use {number} as the narration. We mark your order paid once we see the money.</span></div>
            {data.whatsapp_phone && (
              <a className="wash-small" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${data.whatsapp_phone.replace(/\D/g, '')}?text=${encodeURIComponent(`I have paid ${naira(o.total)} for order ${number}.`)}`}><Icon name="chat" />I have paid: tell the laundry</a>)}
          </section>)}
        {bank && !payNow && <div className="wash-note"><Icon name="card" size={22} /><span>You can pay by bank transfer {o.pay_when === 'delivery' ? 'when your clothes are ready' : 'once we confirm your total'}. The account details will show here.</span></div>}
        {o.status !== 'cancelled' && (
          <>
            <section className="wash-card">
              <div className="wash-row" style={{ alignItems: 'center' }}><strong>{steps[done][1]}</strong><span className="wash-pill">Step {done + 1} of {steps.length}</span></div>
              <div className="wash-bar" aria-hidden="true"><div style={{ width: `${((done + 1) / steps.length) * 100}%` }} /></div>
            </section>
            <section className="wash-card" style={{ gap: 0 }}>
              {steps.map(([icon, name, detail], i) => (
                <div key={name} className={`wash-step${i <= done ? ' done' : ''}`}>
                  <div><i><Icon name={i <= done ? 'check' : icon} /></i>{i < steps.length - 1 && <u />}</div>
                  <div>{name}<small>{detail}</small></div>
                </div>))}
            </section>
          </>)}
        {data.reward && (
          <div className="wash-note"><Icon name="tag" size={22} /><span>{data.reward.more === 0
            ? `Your next order on this page gets ${data.reward.percent}% off`
            : `${data.reward.more} more ${data.reward.more === 1 ? 'order' : 'orders'}, then your next one is ${data.reward.percent}% off`}{data.reward.cap > 0 ? ` (up to ${naira(data.reward.cap)}).` : '.'}</span></div>)}
        <section className="wash-card">
          {lines.map((l, i) => <div key={i}>{row(`${l.qty} × ${l.name}`, l.line_total === null ? 'Quote' : naira(l.line_total), [choiceText(l), l.note].filter(Boolean).join(' · '))}</div>)}
          {!counted && <div className="wash-note"><span>We will count your items at pickup. The total shows here after that.</span></div>}
          <div className="wash-rule" />
          {Number(o.discount) > 0 && <div className="wash-off">{row('Discount', `− ${naira(o.discount)}`, o.discount_label)}</div>}
          {Number(o.staff_discount) > 0 && <div className="wash-off">{row('Discount from the laundry', `− ${naira(o.staff_discount)}`)}</div>}
          {Number(o.speed_fee) > 0 && row('Service speed fee', naira(o.speed_fee))}
          {Number(o.visit_fee) > 0 && row('Visit fee', naira(o.visit_fee))}
          {Number(o.delivery_fee) > 0 && o.delivery_fee_to === 'laundry' && row('Pickup and delivery', naira(o.delivery_fee), o.area_name)}
          <div className="wash-row total"><span>{o.payment_status === 'paid' ? 'Paid' : o.status === 'new' || o.has_quote ? 'Estimated total' : 'Total'}</span><span>{total}</span></div>
          {Number(o.delivery_fee) > 0 && o.delivery_fee_to === 'rider' && row('Delivery fee', naira(o.delivery_fee), 'Paid to the rider, not part of the total')}
          {off > 0 && <div className="wash-off" style={{ fontSize: 13, fontWeight: 600 }}>You saved {naira(off)}</div>}
        </section>
        <div className="wash-note"><Icon name="wallet" size={22} /><span>Keep this page to follow your order. Save the link or bookmark it.</span></div>
        {failed && <div className="wash-error" role="alert">{failed}</div>}
        <Contact business={data} title="Need help?" />
      </main>
      {counted && <footer className="wash-foot"><button type="button" className="wash-button wide" onClick={orderAgain}><Icon name="repeat" size={20} />Order these again</button></footer>}
    </Shell>)
}
