/**
 * frontend/src/modules/hospitality/AllRequests.jsx
 * ROOM-REQ-1 - Reservations → All requests: every guest request, open and finished, with filters, paging and two views (table, board).
 * The server filters and pages (12 a page); money shows how each was paid. "Export this page" saves what is on screen as a CSV file.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { errBox, btnG, th, td, naira } from '../inventory/stockUi'
import { getGuestRequestLog, hospError, toNaira } from '../../services/hospitality.service'
import RequestCard, { PayChip } from './RequestCard'
import { Chips } from './RequestsTab'
import { TYPE_FILTERS } from './requestsFilters'
import { JOB_NAME, toCsv } from './requestsLogic'

const tap = { minHeight: 44 }
const STATUS = [['all', 'All'], ['new', 'New'], ['accepted', 'Accepted'], ['done', 'Done'], ['declined', 'Declined']]
const DAYS = [[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']]
const WORD = { waiting: 'New', confirmed: 'Accepted', done: 'Done', declined: 'Declined', cancelled: 'Cancelled' }
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')

export default function AllRequests({ property, canAct = true, refreshKey, onChanged }) {
  const [q, setQ] = useState('')
  const [typed, setTyped] = useState('')
  const [status, setStatus] = useState('all')
  const [type, setType] = useState('all')
  const [days, setDays] = useState(30)
  const [page, setPage] = useState(1)
  const [mode, setMode] = useState('table')
  const [data, setData] = useState(null)
  const [openId, setOpenId] = useState('')
  const [err, setErr] = useState('')
  const seq = useRef(0)
  const load = useCallback(() => {
    const n = ++seq.current
    getGuestRequestLog(property.id, { status, type, q, days, page, per_page: mode === 'board' ? 24 : 12 })
      .then((x) => { if (n === seq.current) { setData(x); setErr('') } }).catch((e) => { if (n === seq.current) setErr(hospError(e)) })
  }, [property.id, status, type, q, days, page, mode])
  useEffect(() => { load() }, [load, refreshKey])
  useEffect(() => { const t = setTimeout(() => { setQ(typed.trim()); setPage(1) }, 350); return () => clearTimeout(t) }, [typed])
  const pick = (set) => (v) => { set(v); setPage(1); setOpenId('') }
  const save = () => {
    const url = URL.createObjectURL(new Blob([`\uFEFF${toCsv(data.rows)}`], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `guest-requests-page-${data.page}.csv`; a.click(); URL.revokeObjectURL(url)
  }
  const changed = () => { load(); if (onChanged) onChanged() }
  if (!data) return <div style={{ padding: 18, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : <Loading list />}</div>
  const c = data.counts
  return (
    <div style={{ padding: 14, display: 'grid', gap: 12 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input aria-label="Search requests" placeholder="Search room, guest or request" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ ...tap, flex: 1, minWidth: 200, border: `1px solid ${ds.border}`, borderRadius: 10, padding: '0 12px', fontSize: 15 }} />
        <select aria-label="Period" value={days} onChange={(e) => pick(setDays)(Number(e.target.value))} style={{ ...tap, border: `1px solid ${ds.border}`, borderRadius: 10, padding: '0 10px', fontSize: 14 }}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <Chips label="View" items={[['table', 'Table'], ['board', 'Board']]} value={mode} onChange={pick(setMode)} />
        <button type="button" style={{ ...btnG, ...tap }} onClick={save} disabled={!data.rows.length}>Export this page</button>
      </div>
      <Chips label="Status" items={STATUS.map(([k, t]) => [k, t, c[k]])} value={status} onChange={pick(setStatus)} />
      <Chips label="Kind of request" items={TYPE_FILTERS.map(([k, t]) => [k, t, data.types[k]])} value={type} onChange={pick(setType)} />
      <div style={{ color: ds.gray, fontSize: 14 }}>
        {data.total} {data.total === 1 ? 'request' : 'requests'}
        {(data.money.billed_kobo > 0 || data.money.paid_other_kobo > 0) && ` · Added to room bills ${naira(toNaira(data.money.billed_kobo))} · Paid by cash, POS, transfer or card ${naira(toNaira(data.money.paid_other_kobo))}`}
      </div>
      {data.rows.length === 0 && <div style={{ padding: 18, color: ds.gray, textAlign: 'center' }}>No requests match. Try another period or clear the search.</div>}
      {mode === 'table' && data.rows.length > 0 && (
        <div style={{ overflowX: 'auto', border: `1px solid ${ds.border}`, borderRadius: 12 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: ds.fontDm }}>
            <thead><tr style={{ background: '#F6F8FB', textAlign: 'left' }}>{['When', 'Room', 'Guest', 'Request', 'Status', 'Handled by', 'Payment', ''].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {data.rows.map((r) => {
                const live = r.status === 'waiting' || r.status === 'confirmed'
                return [
                  <tr key={r.id} style={{ borderTop: `1px solid ${ds.border}` }}>
                    <td style={td}>{when(r.created_at)}</td><td style={td}>{r.room}</td><td style={td}>{r.guest_name}</td><td style={td}>{r.title}{r.option ? ` · ${r.option}` : ''}</td>
                    <td style={td}>{WORD[r.status] || r.status}</td><td style={td}>{JOB_NAME[r.handled_job] || r.handled_job}</td><td style={td}><PayChip r={r} /></td>
                    <td style={td}>{live && canAct && <button type="button" style={{ ...btnG, ...tap }} aria-expanded={openId === r.id} onClick={() => setOpenId(openId === r.id ? '' : r.id)}>{openId === r.id ? 'Close' : 'Open'}</button>}</td>
                  </tr>,
                  openId === r.id && <tr key={`${r.id}-o`}><td colSpan={8} style={{ padding: 10, background: '#FAFBFD' }}><RequestCard r={r} setErr={setErr} onChanged={changed} canAct={canAct} /></td></tr>]
              })}
            </tbody>
          </table>
        </div>)}
      {mode === 'board' && data.rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12, alignItems: 'start' }}>
          {[['New', ['waiting']], ['Accepted', ['confirmed']], ['Done', ['done']], ['Declined', ['declined', 'cancelled']]].map(([name, sts]) => {
            const rows = data.rows.filter((r) => sts.includes(r.status))
            return (
              <section key={name} aria-label={name} style={{ background: '#F6F8FB', borderRadius: 12, padding: 10, display: 'grid', gap: 8, alignContent: 'start' }}>
                <div style={{ fontWeight: 800 }}>{name} <span style={{ color: ds.gray, fontWeight: 600 }}>({rows.length})</span></div>
                {rows.map((r) => <RequestCard key={r.id} r={r} setErr={setErr} onChanged={changed} canAct={canAct} compact={!(r.status === 'waiting' || r.status === 'confirmed')} />)}
              </section>)
          })}
        </div>)}
      {data.pages > 1 && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnG, ...tap }} disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
          <span style={{ color: ds.gray, fontSize: 14 }}>Page {data.page} of {data.pages}</span>
          <button type="button" style={{ ...btnG, ...tap }} disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>Next</button>
        </div>)}
    </div>
  )
}
