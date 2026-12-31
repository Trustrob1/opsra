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
  const total = `${naira(o.total)}${o.has_quote ? ' + quote' : ''}`
  const row = (label, value, small) => <div className="wash-row"><div><span>{label}</span>{small && <small>{small}</small>}</div><span>{value}</span></div>

  return (
    <Shell title={`${number} · ${data.name}`}>
      <header className="wash-head tall"><Brand name={data.name} /><h1>{title}</h1>
        <p>{[`Order ${number}`, o.speed !== 'regular' ? o.speed[0].toUpperCase() + o.speed.slice(1) : '', visitOnly ? o.visit_slot : o.pickup_slot].filter(Boolean).join(' · ')}</p></header>
      <main className="wash-main over">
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
        <section className="wash-card">
          {lines.map((l, i) => <div key={i}>{row(`${l.qty} × ${l.name}`, l.line_total === null ? 'Quote' : naira(l.line_total), [choiceText(l), l.note].filter(Boolean).join(' · '))}</div>)}
          <div className="wash-rule" />
          {Number(o.speed_fee) > 0 && row('Service speed fee', naira(o.speed_fee))}
          {Number(o.visit_fee) > 0 && row('Visit fee', naira(o.visit_fee))}
          {Number(o.delivery_fee) > 0 && o.delivery_fee_to === 'laundry' && row('Pickup and delivery', naira(o.delivery_fee), o.area_name)}
          <div className="wash-row total"><span>{o.payment_status === 'paid' ? 'Paid' : o.status === 'new' || o.has_quote ? 'Estimated total' : 'Total'}</span><span>{total}</span></div>
          {Number(o.delivery_fee) > 0 && o.delivery_fee_to === 'rider' && row('Delivery fee', naira(o.delivery_fee), 'Paid to the rider, not part of the total')}
        </section>
        <div className="wash-note"><Icon name="wallet" size={22} /><span>Keep this page to follow your order. Save the link or bookmark it.</span></div>
        {failed && <div className="wash-error" role="alert">{failed}</div>}
        <Contact business={data} title="Need help?" />
      </main>
      <footer className="wash-foot"><a className="wash-button wide" href={`/wash/${data.slug}`}><Icon name="plus" size={20} />Place another order</a></footer>
    </Shell>)
}
