/**
 * frontend/src/modules/inventory/HistoryPage.jsx
 * HISTORY-LIST-1 — the History tab. Pick the place and the dates ONCE, then look at it two ways:
 *   By product  every product and size: opening, received, sold, adjusted, moved, closing, available, value, status
 *   Activity    every movement of every product, newest first
 * A product name opens that product's full history with the same place and dates. "Stock on a date" shows the stock on
 * that day for every product. Read only. Cost values show only for people who may see cost prices.
 */
import Loading from '../../components/Loading'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, History, Printer } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getHistoryList, getHistoryFeed, downloadHistoryList, stockError } from '../../services/inventory.service'
import { card, inp, btnG, units, signed, naira, nairaShort, sizeText, th, td } from './stockUi'

const wat = (daysAgo = 0) => new Date(Date.now() + 3600000 - daysAgo * 86400000).toISOString().slice(0, 10)   // Nigerian date
const monthStart = () => `${wat(0).slice(0, 8)}01`
const longDate = (ymd) => (ymd ? new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
const shortDate = (ymd) => (ymd ? new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '')
const WHEN = [['month', 'This month'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['custom', 'Pick dates'], ['ason', 'Stock on a date']]
const SORTS = [['name', 'Name A–Z'], ['most', 'Most stock'], ['drop', 'Biggest drop'], ['lowest', 'Lowest first']]
const KINDS = [['', 'Everything'], ['recv', 'Received & returned'], ['sales', 'Sales'], ['adj', 'Adjustments'], ['move', 'Moves between places']]
const STATUS = { OK: ['In stock', '#E8F8EE', '#1A7A40'], Low: ['Low stock', '#FFF3E0', '#8A4300'], Out: ['Out of stock', '#FDECEC', '#B42318'] }
const KIND_STYLE = {
  import: ['#E0E7FF', '#3730A3'], receive: ['#E8F8EE', '#1A7A40'], return: ['#E8F8EE', '#1A7A40'], adjust: ['#FFF3E0', '#8A4300'],
  hold: ['#E4EDFD', '#1F54B8'], release: ['#E4EDFD', '#1F54B8'], paid: ['#E4EDFD', '#1F54B8'], deliver: ['#EDE9FE', '#5B21B6'],
  transfer_out: ['#F1F5F9', '#334155'], transfer_in: ['#F1F5F9', '#334155'], transfer_cancel: ['#F1F5F9', '#334155'],
}
const tone = (n) => (n < 0 ? ds.red : n > 0 ? ds.green : ds.gray)
const AS_OF_SPAN = 90      // the slider goes back this many days

export default function HistoryPage({ locations, onOpen }) {
  const isMobile = useIsMobile()
  const [view, setView] = useState('product')       // product | activity
  const [loc, setLoc] = useState('')
  const [when, setWhen] = useState('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [asOfBack, setAsOfBack] = useState(0)       // days back from today, the slider
  const [asOfLive, setAsOfLive] = useState(0)
  const [q, setQ] = useState('')
  const [qLive, setQLive] = useState('')
  const [sort, setSort] = useState('name')
  const [kind, setKind] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(true)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const reqId = useRef(0)

  useEffect(() => { const t = setTimeout(() => setAsOfBack(asOfLive), 300); return () => clearTimeout(t) }, [asOfLive])
  useEffect(() => { const t = setTimeout(() => { setQ(qLive); setPage(1) }, 300); return () => clearTimeout(t) }, [qLive])

  const asOfDate = wat(asOfBack)
  const range = useMemo(() => {
    if (when === 'month') return { date_from: monthStart() }
    if (when === '7') return { date_from: wat(6) }
    if (when === '30') return { date_from: wat(29) }
    if (when === 'custom') return { ...(from ? { date_from: from } : {}), ...(to ? { date_to: to } : {}) }
    return {}
  }, [when, from, to])
  const asOfMode = when === 'ason'
  const showAsOf = asOfMode && view === 'product'      // the feed is a list of what happened, so it has no "on a date"
  const query = useMemo(() => {
    const base = { ...(loc ? { location_id: loc } : {}), ...(q ? { q } : {}), page, page_size: size }
    if (view === 'product') return { ...base, ...(asOfMode ? { as_of: asOfDate } : range), sort }
    return { ...base, ...(asOfMode ? { date_from: asOfDate, date_to: asOfDate } : range), ...(kind ? { kind } : {}) }
  }, [view, loc, q, page, size, asOfMode, asOfDate, range, sort, kind])
  const key = `${view}|${JSON.stringify(query)}`

  useEffect(() => {
    const id = ++reqId.current
    setBusy(true)
    ;(view === 'product' ? getHistoryList : getHistoryFeed)(query)
      .then((r) => { if (id === reqId.current) { setData(r); setErr('') } })
      .catch((e) => { if (id === reqId.current) setErr(stockError(e, 'Could not load the history. Please try again.')) })
      .finally(() => { if (id === reqId.current) setBusy(false) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const reset = (fn) => (v) => { fn(v); setPage(1) }
  const pickLoc = reset(setLoc)
  const pickWhen = reset(setWhen)
  const pickView = (v) => { setView(v); setPage(1); setData(null); setErr('') }

  const filters = () => ({ loc, period: when, from: when === 'month' ? monthStart() : from, to, asOf: asOfMode ? asOfDate : null })
  const open = (r) => onOpen?.({ product_id: r.product_id, variant: r.variant || '', title: r.title, filters: filters() })

  const exportCsv = async () => {
    const { page: _p, page_size: _s, ...rest } = query
    setSaving(true)
    try { await downloadHistoryList(rest) } catch (e) { setErr(stockError(e, 'Could not make the file. Please try again.')) } finally { setSaving(false) }
  }

  const rows = data?.rows || []
  const totals = data?.totals
  const mgr = rows.some((r) => r.value !== undefined) || (totals && totals.value !== undefined)
  const where = loc ? (locations || []).find((l) => l.id === loc)?.name || 'One place' : 'All locations'
  const periodLine = asOfMode && view === 'product' ? `Stock on ${longDate(asOfDate)} · ${where}`
    : data?.period ? `${shortDate(data.period.from)} – ${longDate(data.period.to)} · ${where}` : ''
  const link = { border: 'none', background: 'none', padding: 0, color: ds.tealDark, fontWeight: 700, fontSize: 'inherit', cursor: 'pointer', textAlign: 'left', fontFamily: ds.fontDm, textDecoration: 'underline' }
  const chip = (active, text, onClick) => (
    <button key={text} type="button" onClick={onClick} aria-pressed={active}
      style={{ padding: '0 14px', minHeight: 38, borderRadius: 999, border: `1.5px solid ${active ? ds.teal : ds.border}`, background: active ? ds.mint : '#fff', color: ds.dark, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm }}>{text}</button>
  )
  const tab = (id, text) => (
    <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => pickView(id)}
      style={{ minHeight: 44, padding: '0 16px', border: 'none', background: 'none', cursor: 'pointer', fontFamily: ds.fontDm, fontWeight: 700, fontSize: 14.5,
        color: view === id ? ds.tealDark : ds.gray, borderBottom: `3px solid ${view === id ? ds.teal : 'transparent'}`, marginBottom: -1 }}>{text}</button>
  )
  const labelS = { fontSize: 12, fontWeight: 600, color: ds.gray }

  const pager = () => {
    const pages = data?.pages || 1
    const cur = data?.page || 1
    const first = Math.max(1, Math.min(cur - 2, pages - 4))
    const nums = []
    for (let n = first; n <= Math.min(pages, first + 4); n += 1) nums.push(n)
    const pb = (on) => ({ minHeight: 40, minWidth: 40, padding: '0 10px', borderRadius: ds.radius.md, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.teal : '#fff', color: on ? '#fff' : ds.dark, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', fontFamily: ds.fontDm })
    const first1 = (cur - 1) * size + 1
    const total = data?.total_rows || 0
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13, color: ds.gray }}>
          <b style={{ color: ds.dark }}>{total ? `Showing ${first1}–${first1 + rows.length - 1} of ${units(total)}` : 'Showing 0 of 0'}</b>
          <label htmlFor="hp-size">Rows per page</label>
          <select id="hp-size" style={{ ...inp, width: 'auto', minHeight: 38 }} value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1) }}>
            {[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        {pages > 1 && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button type="button" style={{ ...pb(false), opacity: cur <= 1 ? 0.55 : 1 }} disabled={cur <= 1} onClick={() => setPage(cur - 1)}>← Previous</button>
            {nums.map((n) => <button key={n} type="button" aria-current={n === cur ? 'page' : undefined} style={pb(n === cur)} onClick={() => setPage(n)}>{n}</button>)}
            <button type="button" style={{ ...pb(false), opacity: cur >= pages ? 0.55 : 1 }} disabled={cur >= pages} onClick={() => setPage(cur + 1)}>Next →</button>
          </div>
        )}
      </div>
    )
  }

  const statusChip = (s) => { const [t, bg, fg] = STATUS[s] || STATUS.OK; return <span style={{ fontSize: 12, fontWeight: 600, borderRadius: 999, padding: '3px 10px', background: bg, color: fg, whiteSpace: 'nowrap' }}>{t}</span> }
  const num = (n) => <span style={{ color: n ? undefined : ds.gray }}>{units(n)}</span>
  const sg = (n) => <span style={{ color: tone(n) }}>{signed(n)}</span>

  const productTable = () => (
    isMobile ? (
      <div style={{ display: 'grid', gap: 10 }}>
        {rows.map((r) => (
          <div key={`${r.product_id}|${r.variant}`} style={{ ...card, padding: 14, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
              <div><button type="button" onClick={() => open(r)} style={link}>{r.title}</button><div style={{ color: ds.gray, fontSize: 12.5 }}>{sizeText(r.variant)}</div></div>
              {statusChip(r.status)}
            </div>
            {asOfMode ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', textAlign: 'center', fontSize: 13 }}>
                <div><div style={{ fontSize: 11, color: ds.gray }}>ON HAND</div><b style={{ fontSize: 18 }}>{units(r.closing)}</b></div>
                <div><div style={{ fontSize: 11, color: ds.gray }}>AVAILABLE</div><b style={{ fontSize: 18 }}>{units(r.available)}</b></div>
                {mgr && <div><div style={{ fontSize: 11, color: ds.gray }}>VALUE</div><b>{r.value == null ? '—' : nairaShort(r.value)}</b></div>}
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'space-between', textAlign: 'center', fontSize: 13 }}>
                <div><div style={{ fontSize: 11, color: ds.gray }}>OPENING</div><b>{units(r.opening)}</b></div>
                <div><div style={{ fontSize: 11, color: ds.gray }}>IN</div><b style={{ color: ds.green }}>{r.received ? `+${units(r.received)}` : '0'}</b></div>
                <div><div style={{ fontSize: 11, color: ds.gray }}>SOLD</div><b style={{ color: '#5B21B6' }}>{r.sold ? `−${units(r.sold)}` : '0'}</b></div>
                <div><div style={{ fontSize: 11, color: ds.gray }}>ADJ.</div><b style={{ color: tone(r.adjusted) }}>{signed(r.adjusted)}</b></div>
                <div><div style={{ fontSize: 11, color: ds.gray }}>CLOSING</div><b style={{ fontSize: 18 }}>{units(r.closing)}</b></div>
              </div>
            )}
          </div>
        ))}
      </div>
    ) : (
      <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: asOfMode ? 560 : 880 }}>
          <thead>
            <tr style={{ background: ds.light, textAlign: 'left', color: ds.gray, textTransform: 'uppercase', letterSpacing: '.3px' }}>
              <th style={th}>Product</th>
              {!asOfMode && <><th style={{ ...th, textAlign: 'right' }}>Opening</th><th style={{ ...th, textAlign: 'right' }}>Received</th><th style={{ ...th, textAlign: 'right' }}>Sold</th><th style={{ ...th, textAlign: 'right' }}>Adjusted</th><th style={{ ...th, textAlign: 'right' }}>Moved</th></>}
              <th style={{ ...th, textAlign: 'right' }}>{asOfMode ? 'On hand' : 'Closing'}</th>
              <th style={{ ...th, textAlign: 'right' }}>Available</th>
              {mgr && <th style={{ ...th, textAlign: 'right' }}>Value at cost</th>}
              <th style={th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.product_id}|${r.variant}`} style={{ borderTop: `1px solid ${ds.border}` }}>
                <td style={td}><button type="button" onClick={() => open(r)} style={link} aria-label={`See the full history of ${r.title}, ${sizeText(r.variant)}`}>{r.title}</button><div style={{ color: ds.gray, fontSize: 12.5 }}>{sizeText(r.variant)}</div></td>
                {!asOfMode && <>
                  <td style={{ ...td, textAlign: 'right' }}>{units(r.opening)}</td>
                  <td style={{ ...td, textAlign: 'right', color: r.received ? ds.green : ds.gray }}>{r.received ? `+${units(r.received)}` : '0'}</td>
                  <td style={{ ...td, textAlign: 'right', color: r.sold ? '#5B21B6' : ds.gray }}>{r.sold ? `−${units(r.sold)}` : '0'}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{sg(r.adjusted)}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{num(r.moved)}</td>
                </>}
                <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{units(r.closing)}</td>
                <td style={{ ...td, textAlign: 'right' }}>{units(r.available)}</td>
                {mgr && <td style={{ ...td, textAlign: 'right' }}>{r.value == null ? '—' : naira(r.value)}</td>}
                <td style={td}>{statusChip(r.status)}</td>
              </tr>
            ))}
          </tbody>
          {totals && (
            <tfoot>
              <tr style={{ borderTop: `2px solid ${ds.border}`, background: ds.light, fontWeight: 700 }}>
                <td style={td}>All {units(totals.products)} products</td>
                {!asOfMode && <><td style={{ ...td, textAlign: 'right' }}>{units(totals.opening)}</td><td style={{ ...td, textAlign: 'right', color: ds.green }}>{`+${units(totals.received)}`}</td><td style={{ ...td, textAlign: 'right' }}>{`−${units(totals.sold)}`}</td><td style={{ ...td, textAlign: 'right' }}>{signed(totals.adjusted)}</td><td style={{ ...td, textAlign: 'right' }}>{signed(totals.moved)}</td></>}
                <td style={{ ...td, textAlign: 'right' }}>{units(totals.closing)}</td>
                <td style={{ ...td, textAlign: 'right' }}>{units(totals.available)}</td>
                {mgr && <td style={{ ...td, textAlign: 'right' }}>{naira(totals.value)}</td>}
                <td style={td} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    )
  )

  const activityTable = () => (
    isMobile ? (
      <div style={{ display: 'grid', gap: 10 }}>
        {rows.map((m) => (
          <div key={m.id} style={{ ...card, padding: 14, display: 'grid', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <button type="button" onClick={() => open(m)} style={link}>{m.title}{m.variant ? ` · ${m.variant}` : ''}</button>
              <b style={{ color: tone(m.change) }}>{m.change ? signed(m.change) : '—'}</b>
            </div>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>{m.kind_label} · {m.location} · {m.date} {m.time}</div>
            {(m.reason || m.ref || m.invoice_number) && <div style={{ color: ds.gray, fontSize: 13.5 }}>{[m.invoice_number, m.reason, m.ref].filter(Boolean).join(' · ')}</div>}
            <div style={{ color: ds.gray, fontSize: 13.5 }}>{units(m.available_after)} left{m.by ? ` · ${m.by}` : ''}</div>
          </div>
        ))}
      </div>
    ) : (
      <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 820 }}>
          <thead>
            <tr style={{ background: ds.light, textAlign: 'left', color: ds.gray, textTransform: 'uppercase', letterSpacing: '.3px' }}>
              <th style={th}>When</th><th style={th}>Product</th><th style={th}>What happened</th><th style={th}>Where</th><th style={{ ...th, textAlign: 'right' }}>Change</th><th style={{ ...th, textAlign: 'right' }}>Left</th><th style={th}>By</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const [bg, fg] = KIND_STYLE[m.kind] || ['#F1F5F9', '#334155']
              return (
                <tr key={m.id} style={{ borderTop: `1px solid ${ds.border}` }}>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{shortDate(m.date)} · {m.time}</td>
                  <td style={td}><button type="button" onClick={() => open(m)} style={link}>{m.title}</button><div style={{ color: ds.gray, fontSize: 12.5 }}>{sizeText(m.variant)}</div></td>
                  <td style={td}>
                    <span style={{ fontSize: 12, fontWeight: 600, borderRadius: 999, padding: '3px 10px', background: bg, color: fg, whiteSpace: 'nowrap' }}>{m.kind_label}</span>
                    {(m.reason || m.ref || m.invoice_number) && <div style={{ color: ds.gray, fontSize: 12.5, marginTop: 3 }}>{[m.invoice_number, m.reason, m.ref].filter(Boolean).join(' · ')}</div>}
                  </td>
                  <td style={td}>{m.location || '—'}</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: tone(m.change) }}>{m.change ? signed(m.change) : '—'}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{units(m.available_after)}</td>
                  <td style={td}>{m.by || '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  )

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
        <p style={{ margin: 0, color: ds.gray, fontSize: 14 }}>Set the place and dates once. See every product, or everything that happened.</p>
        <div style={{ display: 'flex', gap: 8 }}>
          {view === 'product' && <button type="button" style={btnG} disabled={saving || !rows.length} onClick={exportCsv}><Download size={15} /> {saving ? 'Making the file…' : 'Export CSV'}</button>}
          {!isMobile && <button type="button" style={btnG} onClick={() => window.print()}><Printer size={15} /> Print</button>}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 16px', alignItems: 'flex-end', marginBottom: 12 }}>
        <div style={{ display: 'grid', gap: 4 }}>
          <label htmlFor="hp-where" style={labelS}>Where</label>
          <select id="hp-where" style={{ ...inp, width: 'auto', minWidth: 190, minHeight: 40 }} value={loc} onChange={(e) => pickLoc(e.target.value)}>
            <option value="">All locations</option>
            {(locations || []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div style={{ display: 'grid', gap: 4 }}>
          <label htmlFor="hp-when" style={labelS}>When</label>
          <select id="hp-when" style={{ ...inp, width: 'auto', minWidth: 190, minHeight: 40 }} value={when} onChange={(e) => pickWhen(e.target.value)}>
            {WHEN.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </div>
        {when === 'custom' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <div style={{ display: 'grid', gap: 4 }}><label htmlFor="hp-from" style={labelS}>From</label><input id="hp-from" type="date" style={{ ...inp, width: 'auto', minHeight: 40 }} value={from} max={to || wat(0)} onChange={(e) => reset(setFrom)(e.target.value)} /></div>
            <div style={{ display: 'grid', gap: 4 }}><label htmlFor="hp-to" style={labelS}>To</label><input id="hp-to" type="date" style={{ ...inp, width: 'auto', minHeight: 40 }} value={to} min={from || undefined} max={wat(0)} onChange={(e) => reset(setTo)(e.target.value)} /></div>
          </div>
        )}
      </div>

      {asOfMode && (
        <div style={{ ...card, padding: '14px 16px', marginBottom: 12, display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
            <b>Stock on {longDate(wat(asOfLive))}</b>
            <span style={{ fontSize: 12.5, color: ds.gray }}>{view === 'activity' ? 'Showing what happened on that day' : 'Every product, as it stood that day'}</span>
          </div>
          <input type="range" min={0} max={AS_OF_SPAN} value={AS_OF_SPAN - asOfLive} aria-label="Pick a date to see every product's stock on that day"
            onChange={(e) => { setAsOfLive(AS_OF_SPAN - Number(e.target.value)); setPage(1) }} style={{ width: '100%', accentColor: ds.teal }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: ds.gray }}><span>{shortDate(wat(AS_OF_SPAN))}</span><span>Drag to any date</span><span>Today</span></div>
        </div>
      )}

      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${ds.border}`, marginBottom: 12 }}>
        {tab('product', 'By product')}{tab('activity', 'Activity')}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ display: 'grid', gap: 4 }}>
          <label htmlFor="hp-q" style={labelS}>Find a product</label>
          <input id="hp-q" style={{ ...inp, minWidth: isMobile ? 0 : 260, minHeight: 40 }} placeholder="Name, size or SKU" value={qLive} onChange={(e) => setQLive(e.target.value)} />
        </div>
        {view === 'product' ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}><span style={labelS}>Sort</span>{SORTS.map(([k, t]) => chip(sort === k, t, () => { setSort(k); setPage(1) }))}</div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{KINDS.map(([k, t]) => chip(kind === k, t, () => { setKind(k); setPage(1) }))}</div>
        )}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontSize: 13, marginBottom: 8 }}>
        <span style={{ fontWeight: 600, color: '#334155' }}>{periodLine}</span>
        {view === 'product' && totals && !asOfMode && (totals.adds_up
          ? <span style={{ color: '#166534', fontWeight: 600 }}>✓ Opening + in − out = closing for every product. It adds up.</span>
          : <span role="alert" style={{ color: ds.red, fontWeight: 600 }}>Some products do not add up. Open them to see the movements.</span>)}
      </div>

      {err && <p role="alert" style={{ color: ds.red }}>{err}</p>}
      {data === null && !err && <p style={{ color: ds.gray }}><Loading list /></p>}
      {data && rows.length === 0 && !err && (
        <div style={{ ...card, textAlign: 'center', padding: 36 }}>
          <History size={30} color={ds.teal} />
          <p style={{ color: ds.dark, fontWeight: 600, margin: '10px 0 4px' }}>{q ? 'No product matches that' : 'Nothing to show for this place and period'}</p>
          <p style={{ color: ds.gray, margin: 0 }}>{q ? 'Try a shorter name, or clear the search.' : 'Try another place or a longer period.'}</p>
        </div>
      )}
      {data && rows.length > 0 && (
        <div style={{ opacity: busy ? 0.6 : 1 }}>
          {view === 'product' ? productTable() : activityTable()}
          {pager()}
        </div>
      )}
      {showAsOf && data && data.value_note && <p style={{ fontSize: 12.5, color: ds.gray, marginTop: 10 }}>{data.value_note}</p>}
      {view === 'product' && data && data.value_note && !asOfMode && <p style={{ fontSize: 12.5, color: ds.gray, marginTop: 10 }}>{data.value_note}</p>}
    </div>
  )
}
