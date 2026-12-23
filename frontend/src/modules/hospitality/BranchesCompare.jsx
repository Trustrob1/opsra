/**
 * frontend/src/modules/hospitality/BranchesCompare.jsx
 * BRANCHES-4b — the branches compared over the last 7 or 30 days, from each branch's own hotel report.
 */
import { useEffect, useState } from 'react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { card, nairaShort } from '../inventory/stockUi'
import { getHotelReport, hospError, isoToday, addDays, toNaira, niceDay } from '../../services/hospitality.service'
import { totalOf } from './compareLogic'

const money = (k) => nairaShort(toNaira(k))
const ROWS = [
  ['Total revenue', (r) => money(r.revenue)],
  ['Room nights revenue', (r) => money(r.roomRevenue)],
  ['Short stay revenue', (r) => money(r.shortRevenue)],
  ['Food, drinks and mini-bar', (r) => money(r.revenue - r.roomRevenue - r.shortRevenue)],
  ['Occupancy', (r) => `${r.available ? Math.round(1000 * r.sold / r.available) / 10 : 0}%`],
  ['Room nights sold', (r) => `${r.sold} of ${r.available}`],
  ['Average daily rate', (r) => money(r.sold ? Math.round(r.roomRevenue / r.sold) : 0)],
  ['Short stays', (r) => r.shortStays],
]

export default function BranchesCompare({ branches }) {
  const [days, setDays] = useState(7)
  const [got, setGot] = useState(null)       // { key, reports }
  const [err, setErr] = useState('')
  const ids = branches.map((b) => b.id).join(',')
  const end = isoToday()
  const start = addDays(end, 1 - days)
  const key = `${ids}:${start}:${end}`

  useEffect(() => {
    let live = true
    Promise.all(ids.split(',').map((id) => getHotelReport(id, start, end)))
      .then((reports) => { if (live) { setGot({ key, reports }); setErr('') } })
      .catch((e) => { if (live) setErr(hospError(e)) })
    return () => { live = false }
  }, [ids, start, end, key])

  const reports = got && got.key === key ? got.reports : null
  const columns = reports ? reports.map((x) => totalOf([x])) : []
  const all = reports ? totalOf(reports) : null
  const cell = { padding: '8px 10px', borderBottom: `1px solid ${ds.border}`, fontSize: 14, color: ds.dark, textAlign: 'right', whiteSpace: 'nowrap' }
  return (
    <section aria-label="Compare branches" style={card}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <h2 style={{ margin: 0, fontSize: 16, color: ds.dark }}>Compare branches</h2>
        <span style={{ color: ds.gray, fontSize: 13 }}>{niceDay(start)} to {niceDay(end)}</span>
        <span style={{ flex: 1 }} />
        {[7, 30].map((n) => (
          <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}
            style={{ border: `1.5px solid ${ds.border}`, borderRadius: 10, minHeight: 40, padding: '0 14px', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, background: days === n ? '#2467E3' : '#fff', color: days === n ? '#fff' : ds.gray }}>{n} days</button>))}
      </div>
      {err && <div role="alert" style={{ color: '#9B2C2C', fontSize: 14 }}>{err}</div>}
      {!reports && !err && <div style={{ color: ds.gray }}><Loading icon="reports" text="Comparing your branches…" /></div>}
      {reports && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={{ ...cell, textAlign: 'left' }} />
              {branches.map((b) => <th key={b.id} style={cell}>{b.name}</th>)}
              <th style={cell}>All</th>
            </tr></thead>
            <tbody>
              {ROWS.map(([label, show]) => (
                <tr key={label}>
                  <th style={{ ...cell, textAlign: 'left', fontWeight: 500, color: ds.gray, whiteSpace: 'normal' }}>{label}</th>
                  {columns.map((c, i) => <td key={branches[i].id} style={cell}>{show(c)}</td>)}
                  <td style={{ ...cell, fontWeight: 800 }}>{show(all)}</td>
                </tr>))}
            </tbody>
          </table>
        </div>)}
    </section>
  )
}
