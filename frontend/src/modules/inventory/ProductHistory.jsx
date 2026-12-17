/**
 * frontend/src/modules/inventory/ProductHistory.jsx
 * PRODUCT-HISTORY-1 — one product (and size) from its first movement: opening and closing stock for a period, what
 * moved, the stock on any date (drag the slider), a balance-over-time chart, and every movement with the balance after
 * it, filtered, paged and exportable. Read only. Cost values show only for people who may see cost prices.
 */
import Loading from '../../components/Loading'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Download } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getProductHistory, downloadProductHistory, stockError } from '../../services/inventory.service'
import { card, inp, btnG, units, signed, naira, nairaShort, sizeText, th, td } from './stockUi'

const wat = (daysAgo = 0) => new Date(Date.now() + 3600000 - daysAgo * 86400000).toISOString().slice(0, 10)   // Nigerian date
const longDate = (ymd) => (ymd ? new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
const shortDate = (ymd) => (ymd ? new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '')
const PERIODS = [['all', 'Since the start'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['custom', 'Pick dates']]
const KINDS = [['', 'Everything'], ['recv', 'Received & returned'], ['sales', 'Sales'], ['adj', 'Adjustments'], ['move', 'Moves between places']]
const KIND_STYLE = {
  import: ['#E0E7FF', '#3730A3'], receive: ['#E8F8EE', '#1A7A40'], return: ['#E8F8EE', '#1A7A40'], adjust: ['#FFF3E0', '#9A4B00'],
  hold: ['#E4EDFD', '#1F54B8'], release: ['#E4EDFD', '#1F54B8'], paid: ['#E4EDFD', '#1F54B8'], deliver: ['#EDE9FE', '#5B21B6'],
  transfer_out: ['#F1F5F9', '#334155'], transfer_in: ['#F1F5F9', '#334155'], transfer_cancel: ['#F1F5F9', '#334155'],
}

const changeText = (r) => {
  if (r.change) return signed(r.change)
  if (r.held_change > 0) return `Reserved ${units(r.held_change)}`
  if (r.held_change < 0 && r.sold_change > 0) return `To deliver ${units(r.sold_change)}`
  if (r.held_change < 0) return `Released ${units(-r.held_change)}`
  return '—'
}
const tone = (n) => (n < 0 ? ds.red : n > 0 ? ds.green : ds.gray)

export default function ProductHistory({ product, locations, onBack }) {
  const isMobile = useIsMobile()
  const f0 = product.filters || {}                  // HISTORY-LIST-1: the place and dates chosen on the History list
  const [loc, setLoc] = useState(f0.loc || '')
  const [period, setPeriod] = useState(f0.asOf ? 'all' : f0.period === '7' || f0.period === '30' ? f0.period : f0.period === 'month' || f0.period === 'custom' ? 'custom' : 'all')
  const [from, setFrom] = useState(!f0.asOf && (f0.period === 'month' || f0.period === 'custom') ? f0.from || '' : '')
  const [to, setTo] = useState(!f0.asOf && f0.period === 'custom' ? f0.to || '' : '')
  const [kind, setKind] = useState('')
  const [tab, setTab] = useState('moves')            // moves | sales | price  (PRODUCT-HISTORY-2)
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const [asOfLive, setAsOfLive] = useState(f0.asOf || null)     // the slider, instantly
  const [asOf, setAsOf] = useState(f0.asOf || null)             // what is asked of the server, a moment after the slider stops
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(true)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const reqId = useRef(0)

  useEffect(() => { const t = setTimeout(() => setAsOf(asOfLive), 300); return () => clearTimeout(t) }, [asOfLive])

  const range = useMemo(() => {
    if (period === 'all') return {}
    if (period === 'custom') return { ...(from ? { date_from: from } : {}), ...(to ? { date_to: to } : {}) }
    return { date_from: wat(Number(period) - 1) }
  }, [period, from, to])
  const query = useMemo(() => ({
    product_id: product.product_id, ...(product.variant != null ? { variant: product.variant } : {}),
    ...(loc ? { location_id: loc } : {}), ...range, ...(asOf ? { as_of: asOf } : {}), ...(kind ? { kind } : {}),
    page, page_size: size,
  }), [product.product_id, product.variant, loc, range, asOf, kind, page, size])
  const key = JSON.stringify(query)

  useEffect(() => {
    const id = ++reqId.current
    setBusy(true)
    getProductHistory(query).then((r) => { if (id === reqId.current) { setData(r); setErr('') } })
      .catch((e) => { if (id === reqId.current) setErr(stockError(e, 'Could not load this history. Please try again.')) })
      .finally(() => { if (id === reqId.current) setBusy(false) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const reset = (fn) => (...a) => { fn(...a); setPage(1); setAsOfLive(null); setAsOf(null) }
  const pickLoc = reset(setLoc)
  const pickPeriod = reset(setPeriod)
  const pickFrom = reset(setFrom)
  const pickTo = reset(setTo)
  const pickKind = (v) => { setKind(v); setPage(1) }

  const series = data?.series || []
  const asOfDate = asOfLive || data?.as_of?.date || data?.period?.to
  const sIdx = Math.max(0, series.reduce((best, p, i) => (p.date <= asOfDate ? i : best), 0))

  const chart = useMemo(() => {
    if (!series.length) return null
    const X = (i) => 44 + (series.length === 1 ? 330 : (i * 660) / (series.length - 1))
    const max = Math.max(20, Math.ceil(Math.max(...series.map((p) => p.on_hand)) / 20) * 20)
    const Y = (v) => 150 - (v / max) * 134
    let line = `M${X(0)} ${Y(series[0].on_hand)}`
    for (let i = 1; i < series.length; i += 1) line += ` L${X(i)} ${Y(series[i - 1].on_hand)} L${X(i)} ${Y(series[i].on_hand)}`
    const area = `M${X(0)} 150 L${X(0)} ${Y(series[0].on_hand)}${line.slice(line.indexOf(' L'))} L${X(series.length - 1)} 150 Z`
    const ticks = [0, Math.floor((series.length - 1) / 2), series.length - 1].filter((v, i, a) => a.indexOf(v) === i)
    return { line, area, max, X, Y, ticks }
  }, [series])

  const exportCsv = async () => {
    const { page: _p, page_size: _s, ...rest } = query
    setSaving(true)
    try { await downloadProductHistory(rest) } catch (e) { setErr(stockError(e, 'Could not make the file. Please try again.')) } finally { setSaving(false) }
  }

  const chip = (active, text, onClick) => (
    <button key={text} type="button" onClick={onClick} aria-pressed={active}
      style={{ padding: '0 14px', minHeight: 38, borderRadius: 999, border: `1.5px solid ${active ? ds.teal : ds.border}`, background: active ? ds.mint : '#fff', color: ds.dark, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm }}>{text}</button>
  )
  const s = data?.summary
  const a = data?.as_of
  const p = data?.product
  const cell = (label, value, sub, color, bg) => (
    <div key={label} style={{ flex: '1 1 140px', padding: '12px 16px', borderRight: `1px solid ${ds.border}`, background: bg || '#fff', minWidth: 0 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: ds.gray, textTransform: 'uppercase', letterSpacing: '.4px' }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, color: color || ds.dark, marginTop: 2 }}>{value}</div>
      {sub ? <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 2 }}>{sub}</div> : null}
    </div>
  )
  const cost = s && s.opening_value !== undefined
  const pager = () => {
    const pages = data?.pages || 1
    const cur = data?.page || 1
    const first = Math.max(1, Math.min(cur - 2, pages - 4))
    const nums = []
    for (let n = first; n <= Math.min(pages, first + 4); n += 1) nums.push(n)
    const pb = (on) => ({ minHeight: 40, minWidth: 40, padding: '0 10px', borderRadius: ds.radius.md, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.teal : '#fff', color: on ? '#fff' : ds.dark, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', fontFamily: ds.fontDm })
    const first1 = (cur - 1) * size + 1
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13, color: ds.gray }}>
          <b style={{ color: ds.dark }}>{data.total_rows ? `Showing ${first1}–${first1 + data.rows.length - 1} of ${units(data.total_rows)}` : 'Showing 0 of 0'}</b>
          <label htmlFor="ph-size">Rows per page</label>
          <select id="ph-size" style={{ ...inp, width: 'auto', minHeight: 38 }} value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1) }}>
            {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        {pages > 1 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...pb(false), opacity: cur <= 1 ? 0.5 : 1 }} disabled={cur <= 1} onClick={() => setPage(cur - 1)}>← Previous</button>
            {nums.map((n) => <button key={n} type="button" style={pb(n === cur)} aria-label={`Page ${n}`} aria-current={n === cur ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>)}
            <button type="button" style={{ ...pb(false), opacity: cur >= pages ? 0.5 : 1 }} disabled={cur >= pages} onClick={() => setPage(cur + 1)}>Next →</button>
          </div>
        )}
      </div>
    )
  }
  const badge = (r) => {
    const [bg, fg] = KIND_STYLE[r.kind] || ['#F1F5F9', '#334155']
    return <span style={{ fontSize: 12, fontWeight: 600, borderRadius: 999, padding: '3px 10px', background: bg, color: fg, whiteSpace: 'nowrap' }}>{r.kind_label}</span>
  }
  const money = (v) => (v == null ? '—' : naira(v))
  const salesView = () => {
    const sm = data.sales.summary
    const wide = data.sales.rows.length > 0
    return (
      <>
        <div style={{ ...card, padding: 0, overflow: 'hidden', marginBottom: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap' }}>
            {cell('Deliveries', units(sm.deliveries), `${units(sm.units)} units in this period`)}
            {cell('Revenue', nairaShort(sm.revenue), sm.unpriced_units ? `${units(sm.unpriced_units)} units have no price recorded` : 'at the invoice price', ds.dark)}
            {sm.cost !== undefined && cell('Cost of what was sold', nairaShort(sm.cost), sm.unknown_cost_units ? `${units(sm.unknown_cost_units)} units have no cost recorded` : 'cost at the time')}
            {sm.profit !== undefined && cell('Profit', nairaShort(sm.profit), 'revenue minus cost', sm.profit < 0 ? ds.red : ds.green, ds.mint)}
          </div>
        </div>
        {!wide ? (
          <div style={{ ...card, textAlign: 'center', padding: 32 }}>
            <p style={{ color: ds.dark, fontWeight: 600, margin: '0 0 4px' }}>No deliveries in this period</p>
            <p style={{ color: ds.gray, margin: 0 }}>Delivered sales appear here with the price, the customer and the invoice.</p>
          </div>
        ) : (
          <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
              <thead><tr style={{ background: ds.light, color: ds.gray, textAlign: 'left' }}>
                <th scope="col" style={th}>Delivered</th><th scope="col" style={th}>Invoice</th><th scope="col" style={th}>Customer</th>
                <th scope="col" style={{ ...th, textAlign: 'right' }}>Qty</th><th scope="col" style={{ ...th, textAlign: 'right' }}>Price each</th>
                <th scope="col" style={{ ...th, textAlign: 'right' }}>Total</th>
                {sm.profit !== undefined && <th scope="col" style={{ ...th, textAlign: 'right' }}>Profit</th>}
              </tr></thead>
              <tbody>
                {data.sales.rows.map((r) => (
                  <tr key={r.id} style={{ borderTop: `1px solid ${ds.border}` }}>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}><b style={{ color: ds.dark }}>{longDate(r.date)}</b><div style={{ color: ds.gray, fontSize: 12.5 }}>{r.location}</div></td>
                    <td style={td}>{r.invoice_number || '—'}</td>
                    <td style={td}>{r.customer || '—'}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{units(r.quantity)}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{r.unit_price == null ? <span style={{ color: ds.gray }}>not recorded</span> : money(r.unit_price)}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{money(r.total)}</td>
                    {sm.profit !== undefined && <td style={{ ...td, textAlign: 'right', color: r.profit == null ? ds.gray : r.profit < 0 ? ds.red : ds.green, fontWeight: 600 }}>{money(r.profit)}</td>}
                  </tr>))}
              </tbody>
            </table>
          </div>
        )}
        {data.sales.total > data.sales.shown && <p style={{ color: ds.gray, fontSize: 12.5, margin: '10px 0 0' }}>Showing the latest {data.sales.shown} of {units(data.sales.total)} deliveries. Pick a shorter period to see the rest.</p>}
      </>
    )
  }
  const priceView = () => {
    const pc = data.price_cost
    const list = (title, hint, rows, fmt, empty) => (
      <div style={{ ...card, flex: '1 1 320px', minWidth: 0 }}>
        <div style={{ fontWeight: 700, color: ds.dark }}>{title}</div>
        <div style={{ fontSize: 12.5, color: ds.gray, margin: '2px 0 10px' }}>{hint}</div>
        {rows.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>{empty}</p> : (
          <div style={{ display: 'grid', gap: 0 }}>
            {[...rows].reverse().map((r, i, a) => {
              const prev = a[i + 1]
              const cur = fmt(r)
              const diff = prev ? cur.n - fmt(prev).n : null
              return (
                <div key={`${r.date}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '9px 0', borderTop: i ? `1px solid ${ds.border}` : 'none', fontSize: 14 }}>
                  <span style={{ color: ds.gray }}>{longDate(r.date)}{cur.note ? ` · ${cur.note}` : ''}</span>
                  <span><b style={{ color: ds.dark }}>{money(cur.n)}</b>{diff ? <span style={{ marginLeft: 8, fontSize: 12.5, fontWeight: 600, color: diff > 0 ? ds.green : ds.red }}>{diff > 0 ? '▲' : '▼'} {nairaShort(Math.abs(diff))}</span> : null}</span>
                </div>)
            })}
          </div>)}
      </div>
    )
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {list('Selling price', 'Each time the price on a delivered sale changed.', pc.price, (r) => ({ n: r.unit_price }), 'No priced deliveries yet.')}
        {pc.cost && list('Average cost', 'Each time the average cost of this product changed.', pc.cost,
          (r) => ({ n: r.avg_cost, note: r.ref || (r.why === 'import' ? 'starting stock' : r.why === 'receive' ? 'goods received' : '') }), 'No cost recorded yet.')}
      </div>
    )
  }
  const showVal = (f, v) => {
    if (v == null || v === '') return 'empty'
    if (f === 'price' || f === 'cost_price') return naira(v)
    if (f === 'is_active' || f === 'catalog_visible' || f === 'available') return v ? 'Yes' : 'No'
    if (f === 'variants') return Array.isArray(v) ? v.map((x) => `${x.title}${x.price != null ? ` ${naira(x.price)}` : ''}`).join(', ') || 'none' : String(v)
    return String(v)
  }
  const stamp = (iso) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? { day: '', time: '' } : {
      day: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }),
      time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }),
    }
  }
  const editsView = () => {
    const e = data.edits
    if (e.unavailable) return <div style={{ ...card, color: ds.gray }}>The edit log could not be loaded right now. Please try again in a moment.</div>
    if (!e.rows.length) {
      return (
        <div style={{ ...card, textAlign: 'center', padding: 32 }}>
          <p style={{ color: ds.dark, fontWeight: 600, margin: '0 0 4px' }}>No edits recorded yet</p>
          <p style={{ color: ds.gray, margin: 0 }}>From now on, every change to this product's price, cost, name, low stock level, SKU or barcode is listed here with who made it. Changes made before this started are not in the log.</p>
        </div>
      )
    }
    return (
      <div style={{ ...card, padding: 0 }}>
        {e.rows.map((r, i) => {
          const t = stamp(r.created_at)
          return (
            <div key={r.id || i} style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', padding: '14px 16px', borderTop: i ? `1px solid ${ds.border}` : 'none' }}>
              <div style={{ flex: '0 0 170px', minWidth: 0 }}>
                <b style={{ color: ds.dark }}>{t.day}</b>
                <div style={{ color: ds.gray, fontSize: 12.5 }}>{t.time}{r.by ? ` · ${r.by}` : ''}</div>
              </div>
              <div style={{ flex: '1 1 260px', minWidth: 0, display: 'grid', gap: 4 }}>
                {r.size ? <span style={{ justifySelf: 'start', background: ds.light, borderRadius: 999, padding: '2px 10px', fontSize: 12.5, color: '#334155' }}>{r.size}</span> : null}
                {r.changes.map((c) => (
                  <div key={c.field} style={{ fontSize: 14, color: '#334155' }}>
                    {r.action === 'product.archived' ? <b style={{ color: ds.dark }}>Put out of use</b>
                      : r.action === 'product.restored' ? <b style={{ color: ds.dark }}>Brought back into use</b>
                      : r.action === 'product.removed_from_catalog' ? <b style={{ color: ds.dark }}>Removed from the catalog</b>
                      : <><b style={{ color: ds.dark }}>{c.label}</b>: <span style={{ color: ds.gray }}>{showVal(c.field, c.from)}</span> → <b>{showVal(c.field, c.to)}</b></>}
                  </div>))}
              </div>
            </div>)
        })}
        {e.total > e.rows.length && <p style={{ color: ds.gray, fontSize: 12.5, margin: 0, padding: '10px 16px', borderTop: `1px solid ${ds.border}` }}>Showing the latest {e.rows.length} of {units(e.total)}.</p>}
      </div>
    )
  }
  const detail = (r) => [r.invoice_number && (r.customer ? `${r.invoice_number} · ${r.customer}` : r.invoice_number), r.reason, r.ref].filter(Boolean).join(' · ')

  return (
    <div style={{ opacity: busy && data ? 0.75 : 1, transition: 'opacity .15s' }}>
      <button type="button" onClick={onBack} style={{ ...btnG, minHeight: 40, marginBottom: 12 }}><ArrowLeft size={16} />Back to History</button>
      {err && <p role="alert" style={{ color: ds.red }}>{err}</p>}
      {!data && !err && <p style={{ color: ds.gray }}><Loading list /></p>}
      {data && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 22, color: ds.dark }}>{p.title}{product.variant != null ? ` · ${sizeText(product.variant)}` : ''}</h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, fontSize: 12.5, color: '#334155' }}>
                {[p.sku && `SKU ${p.sku}`, p.barcode && `Barcode ${p.barcode}`, p.reorder_level != null && `Low stock at ${p.reorder_level}`,
                  product.variant == null && p.sizes.length > 1 && `${p.sizes.length} sizes`, p.is_active === false && 'Archived'].filter(Boolean).map((t) => (
                  <span key={t} style={{ background: ds.light, borderRadius: 999, padding: '4px 10px' }}>{t}</span>))}
              </div>
            </div>
            <button type="button" style={{ ...btnG, alignSelf: 'flex-start', opacity: saving ? 0.6 : 1 }} disabled={saving} onClick={exportCsv}><Download size={16} />{saving ? 'Making file…' : 'Export CSV'}</button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 24px', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ds.gray }}>Where</span>
              {chip(!loc, 'All locations', () => pickLoc(''))}
              {(locations || []).filter((l) => l.is_active || l.id === loc).map((l) => chip(loc === l.id, l.name, () => pickLoc(l.id)))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ds.gray }}>Period</span>
              {PERIODS.map(([v, t]) => chip(period === v, t, () => pickPeriod(v)))}
            </div>
          </div>
          {period === 'custom' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
              <div><label style={{ fontSize: 12, fontWeight: 600, color: ds.gray, display: 'block', marginBottom: 4 }} htmlFor="ph-from">From</label>
                <input id="ph-from" type="date" style={{ ...inp, width: 170 }} value={from} max={to || wat()} onChange={(e) => pickFrom(e.target.value)} /></div>
              <div><label style={{ fontSize: 12, fontWeight: 600, color: ds.gray, display: 'block', marginBottom: 4 }} htmlFor="ph-to">To</label>
                <input id="ph-to" type="date" style={{ ...inp, width: 170 }} value={to} min={from || undefined} max={wat()} onChange={(e) => pickTo(e.target.value)} /></div>
            </div>
          )}

          <div style={{ ...card, padding: 0, overflow: 'hidden', marginBottom: 16 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, padding: '10px 16px', background: ds.light, borderBottom: `1px solid ${ds.border}`, fontSize: 12.5, color: ds.gray }}>
              <b style={{ color: '#334155' }}>{longDate(data.period.from)} – {longDate(data.period.to)}</b>
              {s.adds_up ? <b style={{ color: '#1A7A40' }}>✓ Opening + in − out = closing. It adds up.</b> : <b style={{ color: '#9A4B00' }}>These numbers do not add up. Please tell support.</b>}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap' }}>
              {cell('Opening stock', units(s.opening), cost ? (s.opening ? `${nairaShort(s.opening_value)} at cost` : 'before the first record') : null)}
              {cell('Received', `+${units(s.received)}`, `${s.counts.received} ${s.counts.received === 1 ? 'delivery' : 'deliveries'} in`, ds.green)}
              {cell('Sold (delivered)', `−${units(s.sold)}`, `${s.counts.sold} ${s.counts.sold === 1 ? 'delivery' : 'deliveries'} out`, '#5B21B6')}
              {cell('Returned', `+${units(s.returned)}`, s.returned ? 'back from customers' : 'none', ds.green)}
              {cell('Adjusted', signed(s.adjusted), `${s.counts.adjusted} ${s.counts.adjusted === 1 ? 'correction or count' : 'corrections or counts'}`, '#9A4B00')}
              {cell('Moved between places', loc ? signed(s.moved) : units(s.moved), loc ? 'in minus out' : 'net, stays in the business')}
              {cell('Closing stock', units(s.closing), cost ? `${nairaShort(s.closing_value)} at cost` : null, ds.tealDark, ds.mint)}
            </div>
            {cost && data.value_note && <div style={{ padding: '8px 16px', fontSize: 12.5, color: ds.gray, borderTop: `1px solid ${ds.border}` }}>
              Values use today's cost price{s.missing_cost_units ? `; ${units(s.missing_cost_units)} units have no cost price yet` : ''}.</div>}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 18 }}>
            <div style={{ ...card, flex: '2 1 480px', minWidth: 0, padding: '16px 16px 12px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                <b style={{ color: ds.dark }}>Stock over time</b>
                <span style={{ fontSize: 12.5, color: ds.gray }}>On hand · {loc ? (locations.find((l) => l.id === loc)?.name || 'one location') : 'all locations'}</span>
              </div>
              {chart && (
                <svg viewBox="0 0 720 190" role="img" aria-label={`Units on hand over time, ${series[0].on_hand} at the start and ${series[series.length - 1].on_hand} at the end`} style={{ width: '100%', height: 'auto', display: 'block' }}>
                  <line x1="44" x2="704" y1="16" y2="16" stroke={ds.border} />
                  <line x1="44" x2="704" y1="83" y2="83" stroke={ds.border} />
                  <line x1="44" x2="704" y1="150" y2="150" stroke="#CBD5E1" />
                  <text x="38" y="20" textAnchor="end" fontSize="11" fill={ds.gray}>{chart.max}</text>
                  <text x="38" y="87" textAnchor="end" fontSize="11" fill={ds.gray}>{chart.max / 2}</text>
                  <text x="38" y="154" textAnchor="end" fontSize="11" fill={ds.gray}>0</text>
                  {chart.ticks.map((i, n) => <text key={i} x={chart.X(i)} y="172" textAnchor={n === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'} fontSize="11" fill={ds.gray}>{shortDate(series[i].date)}</text>)}
                  <path d={chart.area} fill={ds.teal} fillOpacity="0.1" />
                  <path d={chart.line} fill="none" stroke={ds.teal} strokeWidth="2.5" strokeLinejoin="round" />
                  <line x1={chart.X(sIdx)} x2={chart.X(sIdx)} y1="16" y2="150" stroke={ds.dark} strokeWidth="1.5" strokeDasharray="4 3" />
                  <circle cx={chart.X(sIdx)} cy={chart.Y(series[sIdx].on_hand)} r="6" fill="#fff" stroke={ds.dark} strokeWidth="2.5" />
                </svg>
              )}
              {series.length > 1 && (
                <div style={{ padding: isMobile ? 0 : '0 2.2% 0 5.5%' }}>
                  <input type="range" min={0} max={series.length - 1} value={sIdx} aria-label="Pick a date to see the stock on that day" style={{ width: '100%', accentColor: ds.teal }}
                    onChange={(e) => setAsOfLive(series[Number(e.target.value)].date)} />
                </div>
              )}
              <div style={{ fontSize: 12.5, color: ds.gray, textAlign: 'center' }}>Drag the slider to see your stock on any date in this period.</div>
            </div>

            <div style={{ ...card, flex: '1 1 280px', minWidth: 0, display: 'grid', gap: 10, alignContent: 'start', background: '#FBFCFE' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: ds.gray, textTransform: 'uppercase', letterSpacing: '.4px' }}>Stock on</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: ds.dark }}>{longDate(a.date)}</div>
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                {[['on hand', a.on_hand, ds.dark], ['reserved', a.reserved, '#9A4B00'], ['available', a.available, ds.green]].map(([t, v, c]) => (
                  <div key={t}><div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1, color: c }}>{units(v)}</div><div style={{ fontSize: 12.5, color: ds.gray, marginTop: 4 }}>{t}</div></div>))}
              </div>
              {a.value !== undefined && <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `1px solid ${ds.border}`, paddingTop: 10, fontSize: 13.5 }}>
                <span style={{ color: ds.gray }}>Value at today's cost</span><b>{nairaShort(a.value)}</b></div>}
              <div style={{ fontSize: 12.5, color: ds.gray }}>{a.date === data.period.to && a.today_on_hand === a.on_hand ? 'This is the latest.' : `Today: ${units(a.today_on_hand)} on hand (${a.today_on_hand - a.on_hand === 0 ? 'no change' : `${signed(a.today_on_hand - a.on_hand)} since then`}).`}</div>
              <div style={{ display: 'grid', gap: 8, borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
                {a.locations.map((l) => (
                  <div key={l.location_id}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}><span>{l.name}</span><b>{units(l.on_hand)}</b></div>
                    <div style={{ height: 6, borderRadius: 3, background: ds.border, marginTop: 4 }}><div style={{ height: 6, borderRadius: 3, background: ds.teal, width: `${a.on_hand ? Math.min(100, Math.round((l.on_hand / Math.max(1, ...a.locations.map((x) => x.on_hand))) * 100)) : 0}%` }} /></div>
                  </div>))}
              </div>
            </div>
          </div>

          {data.sales && (
            <div role="tablist" aria-label="History views" style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${ds.border}`, marginBottom: 14, overflowX: 'auto' }}>
              {[['moves', 'Movements'], ['sales', 'Sales'], ['price', 'Price & cost'], ['edits', 'Edits']].map(([k, t]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                  style={{ border: 'none', background: 'none', padding: '10px 16px', minHeight: 44, fontWeight: 700, fontSize: 14.5, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm,
                    color: tab === k ? ds.tealDark : ds.gray, borderBottom: `3px solid ${tab === k ? ds.teal : 'transparent'}`, marginBottom: -1 }}>{t}</button>))}
            </div>
          )}

          {tab === 'sales' && data.sales && salesView()}
          {tab === 'price' && data.price_cost && priceView()}
          {tab === 'edits' && data.edits && editsView()}
          {(tab === 'moves' || !data.sales) && (
          <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
            <b style={{ color: ds.dark, marginRight: 6 }}>Movements</b>
            {KINDS.map(([v, t]) => chip(kind === v, t, () => pickKind(v)))}
          </div>

          {data.rows.length === 0 ? (
            <div style={{ ...card, textAlign: 'center', padding: 32 }}>
              <p style={{ color: ds.dark, fontWeight: 600, margin: '0 0 4px' }}>{data.period.first_move ? 'Nothing matches these filters' : 'No stock changes yet'}</p>
              <p style={{ color: ds.gray, margin: 0 }}>{data.period.first_move ? 'Try a longer period, another type or All locations.' : 'Every receive, adjustment and sale for this product will be listed here.'}</p>
            </div>
          ) : isMobile ? (
            <div style={{ display: 'grid', gap: 10 }}>
              {data.rows.map((r) => (
                <div key={r.id} style={{ ...card, padding: 14, display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>{badge(r)}<span style={{ fontSize: 12.5, color: ds.gray }}>{longDate(r.date)} · {r.time}</span></div>
                  {detail(r) && <div style={{ color: ds.dark, fontWeight: 600, fontSize: 14 }}>{detail(r)}</div>}
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13.5, color: '#334155' }}>
                    <span>{r.location}{r.by ? ` · ${r.by}` : ''}</span>
                    <span><b style={{ color: tone(r.change) }}>{changeText(r)}</b> → {units(r.on_hand_after)}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: ds.gray }}>{units(r.reserved_after)} reserved · {units(r.available_after)} available{r.unit_cost != null ? ` · cost ${nairaShort(r.unit_cost)} each` : ''}</div>
                </div>))}
            </div>
          ) : (
            <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 860 }}>
                <thead><tr style={{ background: ds.light, color: ds.gray, textAlign: 'left' }}>
                  <th scope="col" style={th}>When</th><th scope="col" style={th}>What happened</th><th scope="col" style={th}>Where</th>
                  <th scope="col" style={{ ...th, textAlign: 'right' }}>Change</th><th scope="col" style={{ ...th, textAlign: 'right' }}>On hand after</th>
                  <th scope="col" style={{ ...th, textAlign: 'right' }}>Available after</th><th scope="col" style={th}>By</th>
                </tr></thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id} style={{ borderTop: `1px solid ${ds.border}`, verticalAlign: 'top' }}>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}><b style={{ color: ds.dark }}>{longDate(r.date)}</b><div style={{ color: ds.gray, fontSize: 12.5 }}>{r.time}</div></td>
                      <td style={td}>{badge(r)}{detail(r) && <div style={{ color: '#334155', marginTop: 4 }}>{detail(r)}</div>}{r.unit_cost != null && <div style={{ color: ds.gray, fontSize: 12.5 }}>Cost {nairaShort(r.unit_cost)} each</div>}</td>
                      <td style={td}>{r.location}</td>
                      <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: tone(r.change), whiteSpace: 'nowrap' }}>{changeText(r)}</td>
                      <td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{units(r.on_hand_after)}</td>
                      <td style={{ ...td, textAlign: 'right', color: '#334155' }}>{units(r.available_after)}</td>
                      <td style={{ ...td, color: ds.gray }}>{r.by || '—'}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>
          )}
          {data.rows.length > 0 && pager()}
          </>
          )}
          <p style={{ color: ds.gray, fontSize: 12.5, margin: '14px 0 0' }}>History is permanent. A mistake is fixed with a new Adjusted row; an old row is never edited or deleted.</p>
        </>
      )}
    </div>
  )
}
