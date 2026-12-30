/**
 * frontend/src/modules/hospitality/StockReports.jsx
 * HOSP-5b - Restaurant & Bar > Stock reports: what the stock is worth, what was wasted, and stocktakes (bar count, kitchen count).
 * Also TrailPanel, the "where it went" view for one item (opened from Stock). Money fields are only present for managers.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import HistoryDates from './HistoryDates'
import { periodRange } from './historyDates'
import { toCsv } from './bookingsLogic'
import { pill } from './tabPill'
import { StoreReport } from './StoreRequests'
import { card, lab, inp, btnP, btnG, disabled, nairaShort } from '../inventory/stockUi'
import {
  getStockValue, getWastage, getStockTrail, getStocktakes, getReconciliation, getSalesPoints, startStocktake, getStocktake, saveStocktakeCounts, finishStocktake, cancelStocktake, hospError,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const KIND = { ingredient: 'Kitchen', drink: 'Drinks', shop: 'Shop items', consumable: 'Housekeeping store' }
const when = (v) => { const t = new Date(v); return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }
const UNIT_CHOICES = { pcs: [['pcs', 'pieces']], g: [['g', 'g'], ['kg', 'kg']], ml: [['ml', 'ml'], ['l', 'litres']] }

function Stat({ label, value, note }) {
  return <div style={{ ...card, padding: 14, flex: '1 1 150px' }}><div style={lab}>{label}</div><div style={{ fontSize: 22, fontWeight: 700, color: ds.dark }}>{value}</div>{note && <div style={{ color: ds.gray, fontSize: 13, marginTop: 2 }}>{note}</div>}</div>
}

function Table({ head, rows }) {
  return (
    <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
      <thead><tr style={{ textAlign: 'left', color: ds.gray, fontSize: 12.5 }}>{head.map((h, i) => <th key={h} style={{ padding: '8px 10px', fontWeight: 600, textAlign: i ? 'right' : 'left' }}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, n) => <tr key={n} style={{ borderTop: `1px solid ${ds.border}` }}>{r.map((c, i) => <td key={i} style={{ padding: '9px 10px', textAlign: i ? 'right' : 'left' }}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

function ValueTab({ property, setErr }) {
  const [d, setD] = useState(null)
  useEffect(() => { getStockValue(property.id).then(setD).catch((e) => setErr(hospError(e))) }, [property.id, setErr])
  if (!d) return <div style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></div>
  const money = d.total !== undefined
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {money && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Stat label="Stock worth" value={nairaShort(d.total)} note={d.missing_cost ? `${d.missing_cost} item${d.missing_cost === 1 ? ' has' : 's have'} no cost yet, so they count as ₦0` : undefined} />
        {d.places.map((p) => <Stat key={p.kind} label={KIND[p.kind]} value={nairaShort(p.value)} note={`${p.items} item${p.items === 1 ? '' : 's'}`} />)}
      </div>}
      {d.items.length === 0 ? <div style={{ ...card, color: ds.gray }}>No stock in the places that are counted yet.</div>
        : <div style={card}><Table head={money ? ['Item', 'Where', 'In stock', 'Cost each', 'Worth'] : ['Item', 'Where', 'In stock']}
          rows={d.items.map((r) => [r.label, r.place || KIND[r.kind], r.on_hand_label, ...(money ? [r.cost_each === null ? 'not set' : `₦${r.cost_each}`, r.value === null ? '—' : nairaShort(r.value)] : [])])} /></div>}
      {!money && <div style={{ color: ds.gray, fontSize: 13.5 }}>Values are shown to managers only.</div>}
    </div>
  )
}

function WastageTab({ property, setErr }) {
  const [days, setDays] = useState(30)
  const [d, setD] = useState(null)
  useEffect(() => { getWastage(property.id, days).then(setD).catch((e) => setErr(hospError(e))) }, [property.id, days, setErr])
  const money = d && d.total !== undefined
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([n, l]) => <button key={n} type="button" style={pill(days === n)} onClick={() => { setD(null); setDays(n) }}>{l}</button>)}</div>
      {!d ? <div style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></div> : d.events === 0 ? <div style={{ ...card, color: ds.gray }}>Nothing was wasted, damaged, expired or lost in the last {d.days} days.</div> : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {money && <Stat label="Lost to wastage" value={nairaShort(d.total)} note={`${d.events} time${d.events === 1 ? '' : 's'} in ${d.days} days`} />}
            {d.reasons.map((r) => <Stat key={r.kind} label={r.label} value={r.events} note={money ? nairaShort(r.value) : undefined} />)}
          </div>
          <div style={card}><div style={lab}>By item</div>
            <Table head={money ? ['Item', 'Amount', 'Times', 'Worth'] : ['Item', 'Amount', 'Times']} rows={d.items.map((r) => [r.label, r.quantity_label, r.times, ...(money ? [nairaShort(r.value)] : [])])} /></div>
          <div style={card}><div style={lab}>Latest</div>
            {d.recent.map((r, i) => <div key={i} style={{ padding: '8px 0', borderTop: i ? `1px solid ${ds.border}` : 'none', fontSize: 14, color: ds.dark }}>
              <b>{r.label}</b> · {r.quantity_label}{money && ` · ${nairaShort(r.value)}`}
              <div style={{ color: ds.gray, fontSize: 13 }}>{when(r.when)}{r.by ? ` · ${r.by}` : ''} · {r.kind === 'lost' ? 'Lost or stolen' : 'Wasted'}{r.why ? `: ${r.why}` : ''}</div></div>)}</div>
        </>)}
    </div>
  )
}

const ymd = (n) => { const t = new Date(Date.now() - n * 86400000 + 3600000); return t.toISOString().slice(0, 10) }

function ReconTab({ property, setErr }) {
  const [n, setN] = useState(0)
  const [d, setD] = useState(null)
  useEffect(() => { getReconciliation(property.id, ymd(n)).then(setD).catch((e) => setErr(hospError(e))) }, [property.id, n, setErr])
  const money = d?.places?.some((p) => p.items.some((i) => i.value !== undefined))
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ color: ds.gray, fontSize: 14 }}>For each day: what orders explain against what really left the shelf. Stock taken out by hand with no reason, or found short at a count, shows as unexplained.</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{[[0, 'Today'], [1, 'Yesterday'], [2, '2 days ago'], [3, '3 days ago'], [6, '6 days ago']].map(([k, l]) => <button key={k} type="button" style={pill(n === k)} onClick={() => { setD(null); setN(k) }}>{l}</button>)}</div>
      {!d ? <div style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></div> : d.places.length === 0 && d.no_recipe.length === 0 ? <div style={{ ...card, color: ds.gray }}>No stock moved on this day.</div> : (
        <>
          {d.places.map((p) => (
            <div key={p.kind} style={card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><div style={lab}>{p.place}</div>
                <span style={{ fontSize: 13, fontWeight: 700, color: p.to_check ? '#9B2C2C' : '#2F9E5B' }}>{p.to_check ? `${p.to_check} to check` : 'All explained'}</span></div>
              <Table head={['Item', 'Sold', 'Stock fell by', 'Unexplained', ...(money ? ['Worth'] : [])]}
                rows={p.items.map((i) => [i.label, i.sold_label, i.fell_label, <b key="u" style={{ color: i.unexplained ? '#9B2C2C' : ds.gray }}>{i.unexplained_label || '—'}</b>, ...(money ? [i.value ? nairaShort(i.value) : '—'] : [])])} />
            </div>))}
          {d.no_recipe.length > 0 && (
            <div style={{ ...card, borderColor: '#E4A11B' }}>
              <div style={lab}>Sold, but selling it takes nothing out of stock</div>
              <div style={{ color: ds.gray, fontSize: 13.5, marginBottom: 6 }}>These menu items have no recipe. Add one on the Menu tab so stock stays right.</div>
              {d.no_recipe.map((m) => <div key={m.menu_item_id} style={{ padding: '6px 0', fontSize: 14, color: ds.dark }}>{m.quantity} × <b>{m.name}</b></div>)}
            </div>)}
        </>)}
    </div>
  )
}

function CountSheet({ property, id, setErr, onClose }) {
  const [c, setC] = useState(null)
  const [vals, setVals] = useState({})
  const [units, setUnits] = useState({})
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const load = useCallback(() => getStocktake(property.id, id).then(setC).catch((e) => setErr(hospError(e))), [property.id, id, setErr])
  useEffect(() => { load() }, [load])
  if (!c) return <div style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></div>
  const open = c.status === 'open'
  const money = c.short_value !== undefined
  const run = async (fn) => { setBusy(true); setErr(''); try { setC(await fn()); setVals({}) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const entries = () => Object.entries(vals).filter(([, v]) => v !== undefined).map(([line_id, counted]) => ({ line_id, counted, unit: units[line_id] || undefined }))
  const save = () => run(() => saveStocktakeCounts(property.id, id, entries()))
  const finish = () => run(async () => { if (entries().length) await saveStocktakeCounts(property.id, id, entries()); return finishStocktake(property.id, id) })
  return (
    <div style={{ ...card, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div><b style={{ color: ds.dark }}>{KIND[c.kind]} count{c.location_name ? ` · ${c.location_name}` : ''}</b> <span style={{ color: ds.gray, fontSize: 13.5 }}>· {open ? 'in progress' : c.status === 'finished' ? `finished ${when(c.finished_at)}` : 'cancelled'} · started {when(c.started_at)}{c.started_by_name ? ` by ${c.started_by_name}` : ''}</span></div>
        <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={onClose}>Back</button>
      </div>
      {open && <div style={{ color: ds.gray, fontSize: 13.5 }}>Count what is really on the shelf. Leave a line blank if you did not count it, and it stays as it is. Nothing changes until you finish the count.</div>}
      {!open && c.status === 'finished' && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Stat label="Lines that were off" value={c.off} note={`of ${c.counted_lines} counted`} />
        {money && <Stat label="Short" value={nairaShort(c.short_value)} />}{money && <Stat label="Over" value={nairaShort(c.over_value)} />}</div>}
      <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead><tr style={{ textAlign: 'left', color: ds.gray, fontSize: 12.5 }}><th style={{ padding: '8px 10px' }}>Item</th><th style={{ padding: '8px 10px', textAlign: 'right' }}>Expected</th><th style={{ padding: '8px 10px', textAlign: 'right' }}>Counted</th><th style={{ padding: '8px 10px', textAlign: 'right' }}>Difference</th>{money && !open && <th style={{ padding: '8px 10px', textAlign: 'right' }}>Worth</th>}</tr></thead>
        <tbody>{c.lines.map((l) => {
          const typed = vals[l.line_id]
          return (
            <tr key={l.line_id} style={{ borderTop: `1px solid ${ds.border}` }}>
              <td style={{ padding: '9px 10px' }}>{l.label}</td>
              <td style={{ padding: '9px 10px', textAlign: 'right' }}>{l.expected_label}</td>
              <td style={{ padding: '6px 10px', textAlign: 'right' }}>{open ? (
                <span style={{ display: 'inline-flex', gap: 6 }}>
                  <input aria-label={`Counted ${l.label}`} inputMode="decimal" style={{ ...inp, ...tap, width: 90 }} placeholder={l.counted_label || ''} value={typed ?? ''}
                    onChange={(e) => setVals({ ...vals, [l.line_id]: e.target.value.replace(/[^0-9.]/g, '') })} />
                  {UNIT_CHOICES[l.unit].length > 1 && <select aria-label={`Unit for ${l.label}`} style={{ ...inp, ...tap, width: 76 }} value={units[l.line_id] || l.unit} onChange={(e) => setUnits({ ...units, [l.line_id]: e.target.value })}>
                    {UNIT_CHOICES[l.unit].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}
                </span>) : (l.counted_label || 'not counted')}</td>
              <td style={{ padding: '9px 10px', textAlign: 'right', color: l.variance ? (l.variance < 0 ? '#9B2C2C' : '#2F9E5B') : ds.gray, fontWeight: l.variance ? 700 : 400 }}>{l.variance_label || '—'}</td>
              {money && !open && <td style={{ padding: '9px 10px', textAlign: 'right' }}>{l.variance_value ? nairaShort(l.variance_value) : '—'}</td>}
            </tr>)
        })}</tbody></table></div>
      {open && (sure ? (
        <div role="alertdialog" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ color: ds.dark, fontSize: 14, flex: '1 1 240px' }}>Finish the count? Every counted line that differs will be set to the number you counted. This is recorded in the stock history.</span>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={finish}>Finish count</button>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => setSure(false)}>Keep counting</button></div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={disabled({ ...btnG, ...tap }, busy || !entries().length)} disabled={busy || !entries().length} onClick={save}>Save counts</button>
          <button type="button" style={{ ...btnP, ...tap }} onClick={() => setSure(true)}>Finish count…</button>
          <button type="button" style={disabled({ ...btnG, ...tap }, busy)} disabled={busy} onClick={() => run(() => cancelStocktake(property.id, id))}>Cancel count</button></div>))}
    </div>
  )
}

function StocktakeTab({ property, setErr }) {
  const [list, setList] = useState(null)
  const [openId, setOpenId] = useState('')
  const [busy, setBusy] = useState(false)
  const [own, setOwn] = useState([])                    // sales points that keep their own bar or kitchen stock
  const [bar, setBar] = useState('bar')                 // SHOP-2: the selling place's own name
  useEffect(() => { getSalesPoints(property.id).then((d) => { setBar(d?.places?.bar || 'bar'); setOwn((d?.points || []).flatMap((p) => [
    ...(p.drinks_source === 'own' ? [['drink', p.id, `Count ${p.name} stock`]] : []),
    ...(p.food_source === 'own' ? [['ingredient', p.id, `Count the ${p.name} kitchen`]] : [])])) }).catch(() => setOwn([])) }, [property.id])
  const load = useCallback(() => getStocktakes(property.id).then(setList).catch((e) => setErr(hospError(e))), [property.id, setErr])
  useEffect(() => { load() }, [load])
  const begin = async (kind, pointId) => { setBusy(true); setErr(''); try { const c = await startStocktake(property.id, kind, pointId); setOpenId(c.id); load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  if (openId) return <CountSheet key={openId} property={property} id={openId} setErr={setErr} onClose={() => { setOpenId(''); load() }} />
  if (!list) return <div style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></div>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ ...card, display: 'grid', gap: 8 }}>
        <div style={lab}>Start a count</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[['drink', null, bar === 'bar' ? 'Count the bar' : `Count ${bar}`], ['ingredient', null, own.length ? 'Count the main kitchen' : 'Count the kitchen'], ['consumable', null, 'Count the housekeeping store'], ...own].map(([k, pid, l]) => <button key={`${k}${pid || ''}`} type="button" style={disabled({ ...btnG, ...tap }, busy)} disabled={busy} onClick={() => begin(k, pid)}>{l}</button>)}
        </div>
        <div style={{ color: ds.gray, fontSize: 13.5 }}>Each place is counted on its own. When you finish, the screen shows what was short or over, and what it cost.</div>
      </div>
      {list.items.length === 0 ? <div style={{ ...card, color: ds.gray }}>No counts yet.</div> : (
        <div style={card}><div style={lab}>Earlier counts</div>
          {list.items.map((r, i) => (
            <button key={r.id} type="button" onClick={() => setOpenId(r.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%', textAlign: 'left', background: 'none', border: 'none', borderTop: i ? `1px solid ${ds.border}` : 'none', padding: '10px 0', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, color: ds.dark, minHeight: 44 }}>
              <span><b>{r.place || KIND[r.kind]}</b> · {when(r.started_at)}</span>
              <span style={{ color: ds.gray }}>{r.status === 'open' ? `in progress · ${r.counted_lines}/${r.total_lines} counted` : r.status === 'finished' ? `finished · ${r.adjusted || 0} corrected` : 'cancelled'}</span></button>))}</div>)}
    </div>
  )
}

export function StockReports({ property, setErr }) {
  const [t, setT] = useState('value')
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div role="tablist" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {[['value', 'Stock value'], ['wastage', 'Wastage'], ['recon', 'Reconciliation'], ['count', 'Stocktake'], ['store', 'Store to kitchen']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={t === k} style={pill(t === k)} onClick={() => { setT(k); setErr('') }}>{l}</button>)}
      </div>
      {t === 'value' && <ValueTab key={property.id} property={property} setErr={setErr} />}
      {t === 'wastage' && <WastageTab key={property.id} property={property} setErr={setErr} />}
      {t === 'recon' && <ReconTab key={property.id} property={property} setErr={setErr} />}
      {t === 'count' && <StocktakeTab key={property.id} property={property} setErr={setErr} />}
      {t === 'store' && <StoreReport key={property.id} property={property} setErr={setErr} />}
    </div>
  )
}

/** Where one item went: what it started with, every movement with the balance after it, and what was left.
 * HISTORY-FIND-2: your own dates, one place or all of them, and a download. */
export function TrailPanel({ property, item, setErr, onClose }) {
  const phone = useIsMobile()
  const [period, setPeriod] = useState({ key: '90' })
  const [place, setPlace] = useState('')
  const [got, setGot] = useState(null)
  const asked = useRef(0)
  const want = `${item.product_id}|${place}|${period.key}|${period.from}|${period.to}`
  const d = got && { ...got.data, stale: got.key !== want }     // the last answer stays, faded, while the next one loads
  useEffect(() => {
    const mine = ++asked.current                        // an older answer arriving late is ignored
    const { from, to } = periodRange(period)
    getStockTrail(property.id, item.product_id, from, to, place).then((r) => { if (mine === asked.current) setGot({ key: want, data: r }) }).catch((e) => setErr(hospError(e)))
  }, [property.id, item.product_id, period, place, want, setErr])
  const day = (v) => new Date(`${v}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
  const words = (m) => `${m.label}${m.why ? ` · ${m.why}` : ''}`
  const change = (m) => ({ fontWeight: 700, color: m.change < 0 ? '#9B2C2C' : '#1A7A40', whiteSpace: 'nowrap' })
  const download = () => {
    const csv = toCsv(['Date and time', 'Place', 'What happened', 'Who', 'Change', 'Balance'],
      [...d.moves.map((m) => [when(m.when), m.place, words(m), m.by, m.change, m.after]), [`Start of ${d.date_from}`, '', '', '', '', d.opening]])
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `${item.label || d.label} ${d.date_from} to ${d.date_to}.csv`
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const grid = { display: 'grid', gridTemplateColumns: '112px minmax(0,1fr) 120px 76px 70px', gap: 10, alignItems: 'center' }
  return (
    <div style={{ ...card, marginTop: 10, background: '#fff', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <b style={{ color: ds.dark }}>Where {item.label || d?.label} went</b>
        <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={onClose}>Close</button>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="Place" value={place} onChange={(e) => setPlace(e.target.value)} style={{ ...inp, minHeight: 36, width: phone ? '100%' : 200 }}>
          <option value="">All places</option>
          {d?.places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <HistoryDates period={period} onChange={setPeriod} phone={phone} align="left" periods={['today', 'yesterday', '7', '30', '90', 'pick']} />
        <button type="button" style={disabled({ ...btnG, minHeight: 36 }, !d?.moves.length)} disabled={!d?.moves.length} onClick={download}>Download</button>
      </div>
      {!d ? <div style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></div> : (
        <div style={{ opacity: d.stale ? 0.5 : 1 }}>
          <div style={{ fontSize: 14.5, color: ds.dark, lineHeight: 1.7, marginBottom: 6 }}>
            Start <b>{d.opening_label}</b>
            {d.came_in.map((s) => <span key={s.kind}> · {s.label.toLowerCase()} <b>{s.quantity_label}</b></span>)}
            {d.went_out.map((s) => <span key={s.kind}> · {s.label.toLowerCase()} <b>{s.quantity_label}</b></span>)}
            {' '}· end of {day(d.date_to)} <b>{d.closing_label}</b>
            {d.date_to !== d.today && <span style={{ color: ds.gray }}> ({d.now_label} in stock now)</span>}
          </div>
          {d.moves.length === 0 ? <div style={{ color: ds.gray }}>Nothing moved in these dates.</div> : (
            <>
              {!phone && <div style={{ ...grid, fontSize: 12, fontWeight: 700, color: ds.gray, padding: '6px 0' }}><span>Date and time</span><span>What happened</span><span>Who</span><span style={{ textAlign: 'right' }}>Change</span><span style={{ textAlign: 'right' }}>Balance</span></div>}
              {d.moves.map((m, i) => (phone ? (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderTop: `1px solid ${ds.border}`, fontSize: 13.5 }}>
                  <span style={{ minWidth: 0 }}><b style={{ display: 'block', color: ds.dark }}>{words(m)}</b><span style={{ color: ds.gray, fontSize: 12.5 }}>{when(m.when)}{place ? '' : ` · ${m.place}`}{m.by ? ` · ${m.by}` : ''} · balance {m.after_label}</span></span>
                  <span style={change(m)}>{m.change_label}</span>
                </div>) : (
                <div key={i} style={{ ...grid, padding: '8px 0', borderTop: `1px solid ${ds.border}`, fontSize: 13.5, color: ds.dark }}>
                  <span style={{ color: ds.gray }}>{when(m.when)}</span>
                  <span>{words(m)}{!place && <span style={{ display: 'block', fontSize: 12, color: ds.gray }}>{m.place}</span>}</span>
                  <span style={{ color: ds.gray }}>{m.by}</span>
                  <span style={{ ...change(m), textAlign: 'right' }}>{m.change_label}</span>
                  <b style={{ textAlign: 'right' }}>{m.after_label}</b>
                </div>)))}
            </>)}
          {d.total_moves > d.moves.length && <div style={{ color: ds.gray, fontSize: 13, paddingTop: 6 }}>Showing the newest {d.moves.length} of {d.total_moves} movements. Pick fewer dates to see the rest.</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `1px solid ${ds.border}`, padding: '10px 0 0', fontWeight: 700, fontSize: 13.5, color: ds.dark }}><span>Start of {day(d.date_from)}</span><span>{d.opening_label}</span></div>
        </div>)}
    </div>
  )
}
