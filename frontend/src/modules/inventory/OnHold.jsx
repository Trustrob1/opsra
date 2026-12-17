/**
 * frontend/src/modules/inventory/OnHold.jsx
 * HOLDS-1 — the Inventory "On hold" tab, and the panel behind a product's Held / To deliver numbers: every unit that is
 * on the count but can't be sold, with the reason (paid to deliver, unpaid invoice, move waiting for the owner) and
 * stock on the way. The check line proves the records add up to the stock totals. CSV download.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, PauseCircle } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getHolds, stockError } from '../../services/inventory.service'
import InvoiceEditor from '../invoices/InvoiceEditor'
import { niceDate } from '../invoices/invoiceUi'
import { card, inp, btnG, units, nairaShort, sizeText, errBox } from './stockUi'

const REASON = {
  to_deliver: ['Paid, to deliver', '#E4EDFD', '#1D4ED8'],
  unpaid: ['Unpaid invoice', '#FFF3E0', '#8A4B00'],
  move: ['Move waiting', '#F1ECFD', '#5B3BB0'],
  on_the_way: ['On the way', '#EEF2F5', '#45566B'],
}
const pill = (r) => { const [t, bg, c] = REASON[r] || [r, '#eee', '#333']; return <span style={{ padding: '2px 8px', borderRadius: 999, background: bg, color: c, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{t}</span> }

const status = (r) => {
  if (r.reason === 'to_deliver' || (r.reason === 'unpaid' && r.delivery)) {
    if (r.delivery) return `${r.delivery.status === 'failed' ? "Couldn't deliver, " : r.delivery.status === 'out' ? 'Out now, ' : 'Delivery '}${niceDate(r.delivery.date)}${r.delivery.driver ? ` · ${r.delivery.driver}` : ''}`
    if (r.reason === 'to_deliver') return 'No delivery booked'
  }
  if (r.reason === 'unpaid') return `${nairaShort(r.balance)} to pay`
  if (r.reason === 'move') return r.move_status === 'approved' ? 'Approved, not sent yet' : "Waiting for the owner's approval"
  if (r.reason === 'on_the_way') return 'Not received yet'
  return ''
}

const flag = (r) => (r.stale ? (r.reason === 'unpaid' ? `Unpaid ${r.days} days` : `Waiting ${r.days} days`) : null)

export function CheckLine({ check, onShow }) {
  if (!check) return null
  const held = check.held, del = check.sold_pending
  return (
    <div role="status" style={{ ...card, padding: '10px 14px', marginBottom: 14, fontSize: 13.5, color: ds.dark, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center',
      ...(check.ok ? {} : { background: '#FFF5F5', borderColor: '#F5C2C2' }) }}>
      <span style={{ flex: 1, minWidth: 240 }}>
        <b>{units(check.on_hand)} on hand</b> = {units(check.available)} available + {units(held)} held + {units(del)} paid to deliver
        {check.in_transit_in ? <span style={{ color: ds.gray }}> · {units(check.in_transit_in)} more on the way</span> : null}
      </span>
      <span style={{ color: check.ok ? '#1A7A40' : '#9B2C2C', fontWeight: 600 }}>
        {check.ok ? 'Every held unit is accounted for' : `${check.mismatches.length} count${check.mismatches.length === 1 ? '' : 's'} don't match the records`}
      </span>
      {onShow && (held + del + (check.in_transit_in || 0) > 0 || !check.ok) && <button type="button" style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 13 }} onClick={onShow}>See what's on hold</button>}
    </div>
  )
}

/** filter: {product_id, variant, title} for one product size; reason: start on one reason. */
export default function OnHold({ locations = [], filter = null, reason: startReason = '', compact = false, onChanged }) {
  const isMobile = useIsMobile()
  const [locationId, setLocationId] = useState('')
  const [reason, setReason] = useState(startReason)
  const [q, setQ] = useState('')
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)

  const load = useCallback(() => getHolds({
    ...(locationId ? { location_id: locationId } : {}),
    ...(filter ? { product_id: filter.product_id, variant: filter.variant || '' } : {}),
  }).then((r) => { setData(r); setErr('') }).catch((e) => { setErr(stockError(e, 'Could not load what is on hold.')); setData({ items: [], totals: {} }) }),
  [locationId, filter])
  useEffect(() => { load() }, [load])

  const rows = useMemo(() => {
    const n = q.trim().toLowerCase()
    return (data?.items || []).filter((r) => (!reason || r.reason === reason)
      && (!n || `${r.product} ${r.variant} ${r.ref} ${r.customer || ''} ${r.by || ''}`.toLowerCase().includes(n)))
  }, [data, reason, q])
  const totals = data?.totals || {}

  const csv = () => {
    const head = ['Reason', 'Product', 'Size', 'Location', 'Units', 'For', 'Customer', 'By', 'Since', 'Days', 'Status']
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = rows.map((r) => [REASON[r.reason]?.[0], r.product, sizeText(r.variant), r.location, r.units, r.ref, r.customer, r.by,
      String(r.since || '').slice(0, 10), r.days, status(r)].map(esc).join(','))
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'stock-on-hold.csv'; a.click(); URL.revokeObjectURL(a.href)
  }
  const openRow = (r) => { if (r.ref_type === 'invoice' && data?.can_open_invoices) setOpen(r.ref_id) }
  const th = { padding: '8px 10px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: ds.gray, textTransform: 'uppercase', letterSpacing: '.5px', whiteSpace: 'nowrap' }
  const td = { padding: '10px', fontSize: 14, color: ds.dark, verticalAlign: 'top' }
  const chip = (key, text, n) => (
    <button key={key || 'all'} type="button" onClick={() => setReason(key)} aria-pressed={reason === key}
      style={{ padding: '0 12px', minHeight: 34, borderRadius: 999, border: `1.5px solid ${reason === key ? ds.teal : ds.border}`, background: reason === key ? ds.mint : '#fff', color: ds.dark, fontWeight: 600, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm }}>
      {text}{n !== undefined ? ` · ${units(n)}` : ''}
    </button>
  )
  const mism = data?.check && !data.check.ok ? data.check.mismatches : []

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {!compact && <CheckLine check={data?.check} />}
      {!compact && mism.length > 0 && (
        <div role="alert" style={errBox}>
          These counts don't match the invoices and moves behind them. Tell support, or do a stock count for them:
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {mism.slice(0, 8).map((m, i) => <li key={i}>{m.field === 'sold_pending' ? 'To deliver' : m.field === 'held' ? 'Held' : 'On the way'}: count says {m.count}, records say {m.records}</li>)}
          </ul>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {chip('', 'All', Object.values(totals).reduce((a, b) => a + b, 0))}
        {Object.keys(REASON).map((k) => chip(k, REASON[k][0], totals[k] || 0))}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {!compact && <input style={{ ...inp, flex: '1 1 220px', width: 'auto' }} aria-label="Search product, invoice or customer" placeholder="Search product, invoice or customer" maxLength={100} value={q} onChange={(e) => setQ(e.target.value)} />}
        {locations.length > 1 && (
          <select style={{ ...inp, width: 'auto', minWidth: 170 }} aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        {rows.length > 0 && <button type="button" style={btnG} onClick={csv}><Download size={16} />CSV</button>}
      </div>
      {data?.scope === 'own' && <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>Showing your own sales only.</p>}
      {err && <div role="alert" style={errBox}>{err}</div>}
      {data === null ? <p style={{ color: ds.gray }}><Loading list /></p>
        : rows.length === 0 ? (
          <div style={{ ...card, textAlign: 'center', color: ds.gray }}><PauseCircle size={26} color={ds.teal} />
            <p style={{ margin: '8px 0 0' }}>Nothing on hold{reason ? ' for this reason' : ''}. Everything on the count is available to sell.</p></div>
        ) : isMobile || compact ? (
          <div style={{ display: 'grid', gap: 8 }}>
            {rows.map((r, i) => (
              <div key={`${r.ref_id}${r.product_id}${r.variant}${r.reason}${i}`} role={r.ref_type === 'invoice' && data.can_open_invoices ? 'button' : undefined} tabIndex={0}
                onClick={() => openRow(r)} onKeyDown={(e) => { if (e.key === 'Enter') openRow(r) }}
                style={{ ...card, padding: '12px 14px', display: 'grid', gap: 4, cursor: r.ref_type === 'invoice' && data.can_open_invoices ? 'pointer' : 'default' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <b style={{ flex: 1, minWidth: 160, color: ds.dark }}>{units(r.units)} × {compact ? sizeText(r.variant) : `${r.product} · ${sizeText(r.variant)}`}</b>
                  {pill(r.reason)}{flag(r) && <span style={{ color: '#9B2C2C', fontSize: 12, fontWeight: 700 }}>{flag(r)}</span>}
                </div>
                <div style={{ fontSize: 13.5, color: ds.dark }}>{r.ref}{r.customer ? ` · ${r.customer}` : ''}</div>
                <div style={{ fontSize: 13, color: ds.gray }}>{[r.location, r.by, r.since ? niceDate(String(r.since).slice(0, 10)) : null, status(r)].filter(Boolean).join(' · ')}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ borderBottom: `1px solid ${ds.border}` }}>
                <th style={th}>Reason</th><th style={th}>Product</th><th style={th}>Size</th><th style={th}>Location</th><th style={{ ...th, textAlign: 'right' }}>Units</th>
                <th style={th}>For</th><th style={th}>By</th><th style={th}>Since</th><th style={th}>Status</th>
              </tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.ref_id}${r.product_id}${r.variant}${r.reason}${i}`} onClick={() => openRow(r)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') openRow(r) }}
                    style={{ borderTop: `1px solid ${ds.border}`, cursor: r.ref_type === 'invoice' && data.can_open_invoices ? 'pointer' : 'default' }}>
                    <td style={td}>{pill(r.reason)}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{r.product}</td>
                    <td style={td}>{sizeText(r.variant)}</td>
                    <td style={td}>{r.location || '—'}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{units(r.units)}</td>
                    <td style={td}>{r.ref}{r.customer ? <div style={{ color: ds.gray, fontSize: 13 }}>{r.customer}</div> : null}</td>
                    <td style={td}>{r.by || '—'}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{r.since ? niceDate(String(r.since).slice(0, 10)) : '—'}{flag(r) ? <div style={{ color: '#9B2C2C', fontSize: 12, fontWeight: 700 }}>{flag(r)}</div> : null}</td>
                    <td style={{ ...td, color: ds.gray, fontSize: 13 }}>{status(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {open && <InvoiceEditor docId={open} onClose={() => setOpen(null)} onChanged={() => { load(); onChanged?.() }} />}
    </div>
  )
}
