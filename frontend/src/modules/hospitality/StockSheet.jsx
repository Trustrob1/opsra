/**
 * frontend/src/modules/hospitality/StockSheet.jsx
 * STOCK-SHEET-1 - the daily stock sheet: opening, what moved and what is left, for one day and one place.
 * HISTORY-FIND-2: or for several days (From and To), with each movement's balance.
 * Managers and the storekeeper see every place; a rep sees their own. Read only.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import { Download, Printer, Search, X } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnG, disabled, errBox } from '../inventory/stockUi'
import { printHtml } from '../inventory/printFrame'
import { pill } from './tabPill'
import { getStockSheet, getStockSheetFile, hospError } from '../../services/hospitality.service'
import { columnsFor, shown, signed, level, money, printPage, rangeWords, COLUMN_WORD } from './stockSheetLogic'
import HistoryDates from './HistoryDates'
import { periodRange } from './historyDates'

const GREEN = '#1A7A40'
const RED = '#9B2C2C'
const tone = (n) => (n > 0 ? GREEN : n < 0 ? RED : '#A0A6B1')
const btn = { ...btnG, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }
const time = (v) => new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })

const dayHeading = (v) => new Date(v).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' })

function Moves({ row, words }) {
  if (!row.moves.length) return <div style={{ color: ds.gray, fontSize: 13.5, paddingTop: 8 }}>{words.none}</div>
  return row.moves.map((m, i) => (
    <Fragment key={i}>
      {words.several && (i === 0 || m.at.slice(0, 10) !== row.moves[i - 1].at.slice(0, 10)) && <div style={{ fontSize: 12, fontWeight: 700, color: ds.gray, background: '#F8F9FB', borderRadius: 6, padding: '6px 8px', marginTop: 6 }}>{dayHeading(m.at)}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, borderTop: `1px solid ${ds.border}`, padding: '10px 0' }}>
        <span style={{ minWidth: 0 }}>
          <b style={{ display: 'block', fontSize: 14 }}>{COLUMN_WORD[m.column]}{m.note ? ` · ${m.note}` : ''}</b>
          <span style={{ fontSize: 12.5, color: ds.gray }}>{time(m.at)} · {m.place} · balance {level(m.before, row.unit)} → {level(m.after, row.unit)}{m.by ? ` · ${m.by}` : ''}</span>
        </span>
        <b style={{ color: tone(m.change), whiteSpace: 'nowrap' }}>{signed(m.change, row.unit)}</b>
      </div>
    </Fragment>))
}

function Card({ row, open, onOpen, words }) {
  const parts = columnsFor([row]).filter(([k]) => row[k])
  return (
    <div style={{ ...card, padding: '12px 14px', border: open ? '2px solid #2467E3' : `1px solid ${ds.border}` }}>
      <button type="button" aria-expanded={open} onClick={onOpen} style={{ all: 'unset', cursor: 'pointer', display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', gap: 8, minHeight: 44 }}>
        <span style={{ minWidth: 0 }}>
          <b style={{ display: 'block', fontSize: 15, color: ds.dark }}>{row.label}</b>
          <span style={{ fontSize: 13, color: ds.gray }}>{words.several ? 'Start' : 'Opening'} {level(row.opening, row.unit)}</span>
          {parts.map(([k, l]) => <span key={k} style={{ fontSize: 13, fontWeight: 700, color: tone(row[k]) }}> · {signed(row[k], row.unit)} {l.toLowerCase()}{k === 'sold' && row.sold_value !== null ? ` (${money(row.sold_value)})` : ''}</span>)}
          {!row.adds_up && <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: RED }}>Does not add up</span>}
        </span>
        <span style={{ textAlign: 'right', flex: 'none' }}><b style={{ display: 'block', fontSize: 22, color: ds.dark }}>{level(row.current, row.unit)}</b><span style={{ fontSize: 12, color: ds.gray }}>{words.several ? 'at end' : 'left'}</span></span>
      </button>
      {open && <div style={{ marginTop: 8 }}><Moves row={row} words={words} /></div>}
    </div>)
}

export default function StockSheet({ property }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [place, setPlace] = useState('')
  const [period, setPeriod] = useState({ key: 'today' })
  const [only, setOnly] = useState('moved')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    const { from, to } = periodRange(period)
    return getStockSheet(property.id, from, to, place).then((d) => { setData(d); setErr('') }).catch((e) => setErr(hospError(e)))
  }, [property.id, period, place])
  useEffect(() => { setData(null); setPicked(''); load() }, [load])

  const download = async () => {
    setBusy(true)
    try {
      const url = URL.createObjectURL(await getStockSheetFile(property.id, data.from, data.date, data.location_id))
      const a = document.createElement('a'); a.href = url; a.download = `stock-sheet-${data.from === data.date ? data.date : `${data.from}-to-${data.date}`}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }

  const anyMoved = !!data?.rows.some((r) => r.moved)
  const view = anyMoved ? only : 'all'
  const rows = data ? shown(data.rows, { only: view, q }) : []
  const cols = columnsFor(rows)
  const open = data?.rows.find((r) => r.product_id === picked)
  const words = data ? rangeWords(data) : null
  const th = { padding: '10px 8px', fontSize: 12, fontWeight: 700, color: ds.gray, textAlign: 'right', verticalAlign: 'bottom' }
  const td = { padding: '0 8px', height: 44, textAlign: 'right', borderTop: `1px solid ${ds.border}`, whiteSpace: 'nowrap' }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>Stock sheet</h2>
        <div style={{ fontSize: 13.5, color: ds.gray }}>Pick one day or several. Tap an item to see each movement and the balance.</div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="Place" style={{ ...inp, minHeight: 44, width: phone ? '100%' : 260 }} value={place || data?.location_id || ''} onChange={(e) => setPlace(e.target.value)} disabled={!data}>
          {data?.places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {data?.can_see_all && <option value="all">All places</option>}
        </select>
        <HistoryDates period={period} onChange={setPeriod} phone={phone} align="left" periods={['today', 'yesterday', '7', '30', 'pick']} />
        <span style={{ flex: 1 }} />
        <button type="button" style={disabled(btn, !rows.length)} disabled={!rows.length} onClick={() => printHtml(printPage(data, rows))}><Printer size={16} aria-hidden="true" />Print</button>
        <button type="button" style={disabled(btn, busy || !data)} disabled={busy || !data} onClick={download}><Download size={16} aria-hidden="true" />Excel</button>
      </div>
      {err && <div role="alert" style={errBox}>{err} <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={load}>Try again</button></div>}
      {!data ? (!err && <div style={{ color: ds.gray }}><Loading list /></div>) : (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {anyMoved && [['moved', words.moved], ['all', 'All items']].map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} style={pill(view === k)} onClick={() => setOnly(k)}>{l}</button>)}
            <span style={{ position: 'relative', flex: phone ? '1 1 100%' : '0 1 220px' }}>
              <Search size={15} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
              <input aria-label="Find an item" placeholder="Find an item" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, minHeight: 40, width: '100%', boxSizing: 'border-box', paddingLeft: 32 }} />
            </span>
            <span style={{ marginLeft: 'auto', fontSize: 13.5, fontWeight: 700, color: data.adds_up ? GREEN : RED }}>{data.adds_up ? '✓ All rows add up' : 'Some rows do not add up'}</span>
            <b style={{ fontSize: 13.5, color: ds.dark }}>Sold {money(data.sold_value)}</b>
          </div>
          {!rows.length ? <div style={{ ...card, color: ds.gray }}>{q ? 'No item matches.' : words.several ? 'No stock here in these dates.' : 'No stock here on this day.'}</div>
            : phone ? rows.map((r) => <Card key={r.product_id} words={words} row={r} open={picked === r.product_id} onOpen={() => setPicked((x) => (x === r.product_id ? '' : r.product_id))} />)
              : (
                <div style={{ display: 'grid', gridTemplateColumns: open ? 'minmax(0,1fr) 300px' : 'minmax(0,1fr)', gap: 12, alignItems: 'start' }}>
                  <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                      <thead><tr><th style={{ ...th, textAlign: 'left', paddingLeft: 14 }}>Item</th><th style={th}>{words.start}</th>{cols.map(([k, l]) => <th key={k} style={th}>{l}</th>)}<th style={th}>{words.end}</th><th style={{ ...th, paddingRight: 14 }}>Sold value</th></tr></thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.product_id} onClick={() => setPicked((x) => (x === r.product_id ? '' : r.product_id))} style={{ cursor: 'pointer', background: picked === r.product_id ? '#EAF1FD' : undefined }}>
                            <td style={{ ...td, textAlign: 'left', paddingLeft: 14, whiteSpace: 'normal' }}>
                              <button type="button" aria-expanded={picked === r.product_id} style={{ all: 'unset', cursor: 'pointer', fontWeight: 700, color: ds.dark }}>{r.label}</button>
                              {!r.adds_up && <span style={{ display: 'block', fontSize: 12, fontWeight: 700, color: RED }}>Does not add up</span>}
                            </td>
                            <td style={td}>{level(r.opening, r.unit)}</td>
                            {cols.map(([k]) => <td key={k} style={{ ...td, color: tone(r[k]), fontWeight: r[k] ? 700 : 400 }}>{signed(r[k], r.unit)}</td>)}
                            <td style={{ ...td, fontWeight: 700, fontSize: 16 }}>{level(r.current, r.unit)}</td>
                            <td style={{ ...td, paddingRight: 14 }}>{money(r.sold_value)}</td>
                          </tr>))}
                      </tbody>
                    </table>
                  </div>
                  {open && (
                    <div style={{ ...card, padding: 16, position: 'sticky', top: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <b style={{ fontSize: 16, color: ds.dark }}>{open.label}</b>
                        <button type="button" aria-label="Close" onClick={() => setPicked('')} style={{ ...btnG, minHeight: 36, padding: '0 8px' }}><X size={16} aria-hidden="true" /></button>
                      </div>
                      <div style={{ fontSize: 13, color: ds.gray, margin: '4px 0 10px' }}>{words.several ? 'Start' : 'Opening'} {level(open.opening, open.unit)} · {words.several ? `End ${level(open.current, open.unit)} · every movement, ${words.title}` : `${data.date === data.today ? 'Current' : 'End'} ${level(open.current, open.unit)}`}</div>
                      <Moves row={open} words={words} />
                    </div>)}
                </div>)}
        </>)}
    </div>)
}
