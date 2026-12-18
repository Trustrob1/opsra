/**
 * frontend/src/modules/hospitality/OrderTrail.jsx
 * TRAIL-1 — "Where it went": one order's timeline (who opened it, who made it, who took the cash), where it counted
 * (sales point, prices, stock place, cash) and the stock it used. For cashiers and managers; read only.
 */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { naira } from '../inventory/stockUi'
import { getOrderTrail, hospError, toNaira } from '../../services/hospitality.service'

const clockOf = (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '' }
const cap = { fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: ds.gray, margin: '14px 0 6px' }
const kvRow = { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderTop: `1px solid ${ds.border}`, fontSize: 14 }

function Kv({ k, v }) {
  if (!v) return null
  return <div style={kvRow}><span style={{ color: ds.gray }}>{k}</span><strong style={{ color: ds.dark, textAlign: 'right' }}>{v}</strong></div>
}

export default function OrderTrail({ orderId }) {
  const [t, setT] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    getOrderTrail(orderId).then((r) => { if (live) setT(r) }).catch((e) => { if (live) setErr(hospError(e)) })
    return () => { live = false }
  }, [orderId])
  if (err) return <p role="alert" style={{ color: ds.red, margin: '12px 0 0' }}>{err}</p>
  if (!t) return <div style={{ color: ds.gray, marginTop: 12 }}><Loading list /></div>
  const c = t.counted || {}
  return (
    <section aria-label="Where this order went" style={{ borderTop: `1px solid ${ds.border}`, marginTop: 14 }}>
      <div style={cap}>What happened</div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {t.events.map((e, i) => (
          <li key={`${e.kind}-${i}`} style={{ display: 'flex', gap: 12 }}>
            <span aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <span style={{ width: 11, height: 11, borderRadius: '50%', marginTop: 5, background: e.kind === 'paid' ? '#12684A' : e.kind === 'void' || e.kind === 'cancelled' ? '#B42318' : '#2563EB' }} />
              {i < t.events.length - 1 && <span style={{ flex: 1, width: 2, background: ds.border, margin: '4px 0' }} />}
            </span>
            <div style={{ paddingBottom: 12, minWidth: 0 }}>
              <div style={{ fontSize: 14, color: ds.dark }}><strong>{clockOf(e.at)}</strong> {e.title}{e.amount_kobo != null ? ` ${naira(toNaira(e.amount_kobo))}` : ''}</div>
              {(e.detail || e.by) && <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 1 }}>{[e.by, e.detail].filter(Boolean).join(' · ')}</div>}
            </div>
          </li>))}
      </ol>
      <div style={cap}>Where it counted</div>
      <Kv k="Sale counts for" v={c.sale_for} />
      <Kv k="Menu and prices" v={c.prices_from} />
      <Kv k="Stock taken from" v={(c.stock_from || []).join(', ')} />
      <Kv k="Cash with" v={c.cash_with ? `${c.cash_with}${c.rung_up_from ? ` · ${c.rung_up_from} till` : ''}` : ''} />
      <Kv k="Paid by" v={(c.method || '').replace(/_/g, ' ')} />
      <div style={cap}>Stock used</div>
      {t.stock_used.length === 0
        ? <p style={{ color: ds.gray, fontSize: 13, margin: 0 }}>Nothing recorded yet{c.stock_from_recorded === false ? '. Stock is taken when the order is sent or paid, depending on your settings.' : '.'}</p>
        : t.stock_used.map((u) => <Kv key={`${u.place}-${u.item}`} k={`${u.item} · ${u.place}`} v={`−${u.quantity}`} />)}
    </section>)
}
