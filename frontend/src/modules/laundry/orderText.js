/** LAUNDRY-3: words for an order - status names, the next step, and the WhatsApp message. */
import { dayName, naira } from './public/money'
import { SOFT, TEAL_DARK } from './ui'

export const orderNo = (n) => `L-${String(n).padStart(4, '0')}`
export const STATUS = { new: 'New', picked_up: 'Picked up', washing: 'Washing', ready: 'Ready', out: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled' }

export const pill = { display: 'inline-block', fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '4px 9px', background: SOFT, color: TEAL_DARK }
export const speedPill = (speed) => ({ ...pill, ...(speed === 'urgent' ? { background: '#FFF1D6', color: '#7A4A00' } : speed === 'emergency' ? { background: '#FDE2E1', color: '#8F1D18' } : {}) })

export const moveText = (to, visitOnly) => ({
  picked_up: 'Confirm count', washing: visitOnly ? 'Start cleaning' : 'Start washing', ready: 'Mark ready', out: 'Send out',
  delivered: visitOnly ? 'Mark done' : 'Mark delivered',
}[to])

/** The button on the board: what this order needs next. */
export const stepLabel = (o) => {
  if (o.status === 'cancelled') return 'View'
  if (o.status === 'delivered') return o.payment_status === 'paid' ? 'View' : 'Mark paid'
  if (o.visit_only && o.has_quote) return 'Give price'
  const to = o.visit_only
    ? { new: 'washing', washing: 'delivered' }[o.status]
    : { new: 'picked_up', picked_up: 'washing', washing: 'ready', ready: 'out', out: 'delivered' }[o.status]
  return moveText(to, o.visit_only) || 'Open'
}

/** A ready-made message for where the order is now. The owner reads it in WhatsApp and presses send. */
export const whatsappText = (o) => {
  const no = orderNo(o.number)
  const money = o.has_quote ? '' : o.payment_status === 'paid' ? ` Paid: ${naira(o.total)}.` : ` Total: ${naira(o.total)}.`
  const rider = Number(o.delivery_fee) > 0 && o.delivery_fee_to === 'rider' ? ` Delivery fee ${naira(o.delivery_fee)} is paid to the rider.` : ''
  const visit = [dayName(o.visit_date), o.visit_slot].filter(Boolean).join(', ')
  const pickup = [dayName(o.pickup_date), o.pickup_slot].filter(Boolean).join(', ')
  const body = o.visit_only
    ? { new: `We have your booking ${no}. We will visit on ${visit}.`, washing: `We have started cleaning, order ${no}.`, delivered: `Your cleaning is done, order ${no}. Thank you.` }[o.status]
    : {
      new: `We have your order ${no}. We will pick up on ${pickup}.`,
      picked_up: o.pieces ? `We have picked up and counted your items, order ${no} (${o.pieces} pieces).` : `We have picked up your items, order ${no}.`,
      washing: `Your order ${no} is being washed.`,
      ready: `Your order ${no} is ready.`,
      out: `Your order ${no} is on the way to you.`,
      delivered: `Your order ${no} has been delivered. Thank you.`,
    }[o.status]
  const first = String(o.customer_name || '').split(' ')[0]
  return `Hello ${first}, this is ${o.business}. ${body || `Your order ${no} was cancelled.`}${o.status === 'cancelled' ? '' : money + rider}\n\nFollow your order: ${o.link}`
}
export const whatsappLink = (o) => `https://wa.me/${String(o.customer_phone).replace(/\D/g, '')}?text=${encodeURIComponent(whatsappText(o))}`
