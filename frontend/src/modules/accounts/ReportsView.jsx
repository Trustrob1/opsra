/**
 * frontend/src/modules/accounts/ReportsView.jsx
 * REPORTS-4a — Accounts › Reports: End of day, Sales, Money and Customers. Totals on top, one sheet below with
 * sections; every line opens its own records. The server builds the sheet (routers/accounts_reports.py).
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Calendar, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, Printer, Search, Share2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnG, disabled } from '../invoices/invoiceUi'
import { printHtml } from '../inventory/printFrame'
import { getReport, getReportFile } from '../../services/accounts.service'
import { expError } from '../../services/expenses.service'
import { ErrorBox, OWED, Pager } from './accountsUi'
import { peekNav, clearNav } from '../hospitality/hospNav'
import {
  KINDS, PRESETS, ROWS_PER_PAGE, DETAIL_PER_PAGE, cellColor, cellText, filterRows, pageOf, presetRange, printPage,
  rangeLabel, staffColumn, stepRange,
} from './reportsLogic'

const tool = { ...btnG, minHeight: 38, padding: '0 14px', color: ds.dark, fontSize: 13.5, fontWeight: 700 }
const pick = { ...inp, width: 'auto', minHeight: 34, padding: '0 8px', fontSize: 13.5, fontWeight: 700, maxWidth: 200 }
const num = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
const LINE = '1px solid #EEF0F4'

function Seg({ label, items, value, onPick, full }) {
  return (
    <div role="tablist" aria-label={label} style={{ display: 'flex', gap: 2, padding: 3, background: '#EEF0F4', borderRadius: 10, flex: full ? '1 1 100%' : 'none', minWidth: 0, overflowX: 'auto' }}>
      {items.map(([id, text]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => onPick(id)}
          style={{ flex: full ? 1 : 'none', minHeight: 34, padding: full ? '0 6px' : '0 13px', border: 0, borderRadius: 7, background: value === id ? '#fff' : 'transparent', boxShadow: value === id ? '0 1px 2px rgba(16,24,40,.12)' : 'none', fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, color: value === id ? ds.dark : ds.gray, cursor: 'pointer', whiteSpace: 'nowrap' }}>{text}</button>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ the records behind one line */
function Detail({ detail, isMobile, onCustomer, onStatement }) {
  const [q, setQ] = useState('')
  const [who, setWho] = useState('')
  const [page, setPage] = useState(0)
  const [all, setAll] = useState(false)
  const rows = detail.rows || []
  const staffAt = staffColumn(detail.head || [])
  const people = staffAt < 0 ? [] : [...new Set(rows.map((r) => cellText(r[staffAt])).filter(Boolean))]
  const found = filterRows(rows, q, staffAt, who)
  const view = pageOf(found, page, DETAIL_PER_PAGE)
  const shown = isMobile ? (all ? found : found.slice(0, 3)) : view.items
  const last = (detail.head || []).length - 1
  const cols = (detail.head || []).map((_, i) => (i === last ? '130px' : i === 0 && last > 1 ? 'minmax(0,.8fr)' : 'minmax(0,1.3fr)')).join(' ')
  return (
    <div style={{ padding: isMobile ? '8px 10px 12px' : '12px 20px 14px 54px', background: '#F7FAFF', borderBottom: '1px solid #D6E2FA' }}>
      <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden' }}>
        {detail.stats?.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: isMobile ? 12 : 24, padding: '10px 14px', borderBottom: `1px solid ${ds.border}` }}>
            {detail.stats.map(([label, value]) => (
              <div key={label}><div style={{ fontSize: 12, color: ds.gray, fontWeight: 600 }}>{label}</div><div style={{ fontSize: 15, fontWeight: 800 }}>{cellText(value)}</div></div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '10px 12px', alignItems: 'center', borderBottom: `1px solid ${ds.border}` }}>
          <b style={{ fontSize: 13.5 }}>{detail.title}</b>
          {rows.length > 3 && (
            <div style={{ position: 'relative', flex: '1 1 180px', minWidth: 0 }}>
              <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 12, top: 12 }} />
              <input aria-label={`Search ${detail.title}`} placeholder="Search" maxLength={60} value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} style={{ ...inp, minHeight: 40, paddingLeft: 36 }} />
            </div>
          )}
          {people.length > 1 && (
            <select aria-label="Staff" value={who} onChange={(e) => { setWho(e.target.value); setPage(0) }} style={pick}>
              <option value="">All staff</option>{people.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          )}
        </div>
        {!isMobile && rows.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 14, padding: '0 16px', minHeight: 34, alignItems: 'center', borderBottom: `1px solid ${ds.border}`, fontSize: 12, fontWeight: 700, color: ds.gray }}>
            {detail.head.map((h, i) => <span key={h} style={i === last ? num : undefined}>{h}</span>)}
          </div>
        )}
        {shown.map((r, k) => (isMobile ? (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 12px', borderBottom: LINE, fontSize: 13.5 }}>
            <span style={{ minWidth: 0 }}>
              <b style={{ display: 'block' }}>{cellText(r[detail.head[0] === 'Time' || detail.head[0] === 'Date' ? 1 : 0])}</b>
              <span style={{ fontSize: 12.5, color: ds.gray }}>{r.map(cellText).filter((t, i) => t && i !== last && i !== (detail.head[0] === 'Time' || detail.head[0] === 'Date' ? 1 : 0)).join(' · ')}</span>
            </span>
            <b style={{ whiteSpace: 'nowrap' }}>{cellText(r[last])}</b>
          </div>
        ) : (
          <div key={k} style={{ display: 'grid', gridTemplateColumns: cols, gap: 14, padding: '6px 16px', minHeight: 34, alignItems: 'center', borderBottom: LINE, fontSize: 14 }}>
            {r.map((c, i) => <span key={i} style={{ ...(i === last ? { ...num, fontWeight: 700 } : {}), overflowWrap: 'anywhere' }}>{cellText(c)}</span>)}
          </div>
        )))}
        {rows.length > 0 && found.length === 0 && <div style={{ padding: '10px 16px', fontSize: 13.5, color: ds.gray }}>Nothing matches.</div>}
        {!isMobile && view.pages > 1 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 16px', fontSize: 13, color: ds.gray }}>
            <span>{view.text}</span>
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" aria-label="Previous records" disabled={view.page === 0} onClick={() => setPage(view.page - 1)} style={disabled({ ...btnG, minHeight: 32 }, view.page === 0)}><ChevronLeft size={15} /></button>
              <button type="button" aria-label="Next records" disabled={view.page >= view.pages - 1} onClick={() => setPage(view.page + 1)} style={disabled({ ...btnG, minHeight: 32 }, view.page >= view.pages - 1)}><ChevronRight size={15} /></button>
            </span>
          </div>
        )}
        {isMobile && !all && found.length > 3 && <button type="button" onClick={() => setAll(true)} style={{ ...btnG, width: '100%', border: 0, borderRadius: 0 }}>See all {found.length}</button>}
        {detail.customer && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '10px 12px' }}>
            <button type="button" style={tool} onClick={() => onCustomer(detail.customer)}>Open full history</button>
            <button type="button" style={tool} onClick={() => onStatement(detail.customer)}><Download size={15} />Download statement</button>
          </div>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ one section of the sheet */
function Section({ s, isMobile, open, onToggle, openRows, onRow, onCustomer, onStatement, serverPage, onPage }) {
  const [page, setPage] = useState(0)
  const local = pageOf(s.rows, page, ROWS_PER_PAGE)
  const rows = serverPage ? s.rows : local.items
  const grid = isMobile ? '18px minmax(0,1fr) auto' : '20px minmax(0,1fr) 170px 150px'
  const colour = s.tone === 'owed' ? OWED : ds.dark
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section id={`report-${s.id}`} aria-label={s.title} style={{ scrollMarginTop: 8 }}>
      <button type="button" aria-expanded={open} onClick={onToggle}
        style={{ width: '100%', display: 'grid', gridTemplateColumns: grid, gap: isMobile ? 8 : 14, alignItems: 'center', padding: isMobile ? '0 12px' : '0 20px', minHeight: 46, background: ds.light, border: 0, borderTop: `1px solid ${ds.border}`, borderBottom: `1px solid ${ds.border}`, textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, fontWeight: 800, color: ds.dark }}>
        <Chevron size={15} /><span>{s.title}</span>
        {!isMobile && <span style={{ ...num, color: cellColor(s.total_mid) }}>{cellText(s.total_mid)}</span>}
        <span style={{ ...num, color: colour }}>{cellText(s.total)}</span>
      </button>
      {open && !isMobile && rows.length > 0 && (s.cols?.[0] || s.cols?.[1]) && (
        <div style={{ display: 'grid', gridTemplateColumns: grid, gap: 14, padding: '6px 20px 4px', fontSize: 11.5, fontWeight: 700, color: ds.gray, borderBottom: `1px solid ${ds.border}` }}>
          <span /><span /><span style={num}>{s.cols[0]}</span><span style={num}>{s.cols[1]}</span>
        </div>
      )}
      {open && rows.length === 0 && <div style={{ padding: '12px 20px', fontSize: 14, color: ds.gray }}>{s.empty}</div>}
      {open && rows.map((r) => {
        const key = `${s.id}:${r.id}`
        const on = openRows.has(key)
        const can = !!r.detail
        const RowChevron = on ? ChevronDown : ChevronRight
        const mid = cellText(r.mid)
        const sub = [isMobile && mid && mid !== '—' ? `${s.cols?.[0] ? `${s.cols[0]}: ` : ''}${mid}` : '', r.note].filter(Boolean).join(' · ')
        return (
          <div key={key}>
            <button type="button" aria-expanded={can ? on : undefined} disabled={!can} onClick={() => onRow(key)}
              style={{ width: '100%', display: 'grid', gridTemplateColumns: grid, gap: isMobile ? 8 : 14, alignItems: 'center', padding: isMobile ? '7px 12px' : '0 20px', minHeight: isMobile ? 44 : 36, background: on ? '#EDF3FE' : '#fff', border: 0, borderBottom: LINE, textAlign: 'left', cursor: can ? 'pointer' : 'default', fontFamily: ds.fontDm, fontSize: 14, color: ds.dark }}>
              <span style={{ display: 'inline-flex' }}>{can && <RowChevron size={15} color={on ? ds.teal : ds.gray} />}</span>
              <span style={{ minWidth: 0, fontWeight: on ? 800 : 400 }}>
                {r.label}
                {sub && (isMobile ? <span style={{ display: 'block', fontSize: 12.5, fontWeight: 400, color: r.tone === 'owed' && r.note ? OWED : ds.gray }}>{sub}</span>
                  : <span style={{ marginLeft: 6, fontSize: 13, fontWeight: 400, color: r.tone === 'owed' && s.tone !== 'owed' ? OWED : ds.gray }}>{sub}</span>)}
              </span>
              {!isMobile && <span style={{ ...num, color: cellColor(r.mid) || ds.gray, fontWeight: cellColor(r.mid) ? 700 : 400 }}>{mid}</span>}
              <span style={{ ...num, fontWeight: 700, color: r.tone === 'owed' && s.tone === 'owed' ? OWED : ds.dark, whiteSpace: 'nowrap' }}>{cellText(r.value)}</span>
            </button>
            {on && can && <Detail detail={r.detail} isMobile={isMobile} onCustomer={onCustomer} onStatement={onStatement} />}
          </div>
        )
      })}
      {open && !serverPage && local.pages > 1 && <Pager offset={local.page * ROWS_PER_PAGE} size={ROWS_PER_PAGE} total={s.rows.length} onPage={(o) => setPage(o / ROWS_PER_PAGE)} />}
      {open && serverPage && <Pager offset={serverPage.offset} size={serverPage.limit} total={serverPage.total} onPage={onPage} />}
    </section>
  )
}

/* ------------------------------------------------------------------ the screen */
const saveFile = (blob, name) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export default function ReportsView({ setup, isMobile, segment }) {
  const today = setup.today
  const [kind, setKind] = useState(() => { const n = peekNav('accounts'); return KINDS.some(([id]) => id === n?.kind) ? n.kind : 'end-of-day' })
  const [day, setDay] = useState('')                          // empty: the server's business day
  const [range, setRange] = useState(() => presetRange('week', today))
  const [filters, setFilters] = useState({ department: '', point: '', staff: '', method: '', property: '' })
  const [cust, setCust] = useState({ span: 'year', q: '', sort: 'spent', offset: 0 })
  const [find, setFind] = useState('')
  const [customer, setCustomer] = useState('')
  const [sheet, setSheet] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [shown, setShown] = useState('')                       // which request the sheet on screen answers
  const [shut, setShut] = useState(null)                      // sections closed by the person; null = as the screen starts
  const [openRows, setOpenRows] = useState(() => new Set())
  const [dates, setDates] = useState(false)
  const asked = useRef(0)
  useEffect(() => { clearNav() }, [])

  const current = customer ? 'customer' : kind
  const params = useCallback(() => {
    if (customer) return { key: customer }
    if (kind === 'end-of-day') return day ? { day } : {}
    if (kind === 'sales') return { from: range[0], to: range[1], department: filters.department, point: filters.point, staff: filters.staff, property: filters.property }
    if (kind === 'money') return { from: range[0], to: range[1], department: filters.department, method: filters.method }
    if (kind === 'spending') return { from: range[0], to: range[1], dept: filters.department, paid_from: filters.method }
    if (kind === 'guest-balances') return { from: range[0], to: range[1], property: filters.property }
    return { span: cust.span, q: cust.q, sort: cust.sort, offset: cust.offset }
  }, [customer, kind, day, range, filters, cust])

  useEffect(() => { const t = setTimeout(() => setCust((c) => (c.q === find.trim() ? c : { ...c, q: find.trim(), offset: 0 })), 350); return () => clearTimeout(t) }, [find])
  useEffect(() => {
    const mine = ++asked.current
    const asking = JSON.stringify([current, params()])
    getReport(current, params())
      .then((r) => { if (mine === asked.current) { setSheet(r); setShown(asking); setErr('') } })
      .catch((e) => { if (mine === asked.current) { setSheet(null); setErr(expError(e, 'Could not load the report. Please try again.')) } })
  }, [current, params])
  const loading = !!sheet && shown !== JSON.stringify([current, params()])

  const fresh = () => { setSheet(null); setOpenRows(new Set()); setShut(null) }
  const pickKind = (k) => { setKind(k); setCustomer(''); setDates(false); setFilters({ department: '', point: '', staff: '', method: '', property: '' }); fresh() }
  const openCustomer = (key) => { setCustomer(key); fresh(); window.scrollTo?.(0, 0) }

  const sections = sheet?.sections || []
  const closed = shut || new Set(isMobile ? sections.slice(1).map((s) => s.id) : [])
  const toggle = (id) => { const next = new Set(closed); if (next.has(id)) next.delete(id); else next.add(id); setShut(next) }
  const onRow = (key) => setOpenRows((o) => { const next = new Set(o); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const jump = (id) => {
    const next = new Set(closed); next.delete(id); setShut(next)
    setTimeout(() => document.getElementById(`report-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
  }
  const allOpen = closed.size === 0

  const fileName = (format, what = current, p = null) => `${what}${what === 'end-of-day' ? `-${sheet?.from || ''}` : p?.key ? '-statement' : sheet?.from ? `-${sheet.from}` : ''}.${format}`
  const download = (format, what = current, p = null) => {
    setBusy(format); setErr('')
    getReportFile(what, format, p || params())
      .then((blob) => saveFile(blob, fileName(format, what, p)))
      .catch(() => setErr('The file could not be made. Please try again.'))
      .finally(() => setBusy(''))
  }
  const share = () => {
    setBusy('share'); setErr('')
    getReportFile(current, 'pdf', params())
      .then(async (blob) => {
        const file = new File([blob], fileName('pdf'), { type: 'application/pdf' })
        if (navigator.canShare?.({ files: [file] })) {
          try { await navigator.share({ files: [file], title: sheet.title }) } catch (e) { if (e?.name !== 'AbortError') saveFile(blob, file.name) }
        } else saveFile(blob, file.name)
      })
      .catch(() => setErr('The file could not be made. Please try again.'))
      .finally(() => setBusy(''))
  }

  const shownRange = kind === 'end-of-day' ? [day || sheet?.from || today, day || sheet?.from || today] : range
  const step = (dir) => {
    const [a, b] = stepRange(shownRange[0], shownRange[1], dir, today)
    if (kind === 'end-of-day') setDay(a); else setRange([a, b])
    fresh()
  }
  const atEnd = shownRange[1] >= today
  const dated = !customer && kind !== 'customers'

  const datePicker = dated && (
    <div style={{ display: 'flex', gap: 8, position: 'relative', flex: isMobile ? '1 1 100%' : 'none' }}>
      <button type="button" aria-label="Earlier" style={tool} onClick={() => step(-1)}><ChevronLeft size={15} /></button>
      <button type="button" aria-expanded={dates} style={{ ...tool, flex: isMobile ? 1 : 'none' }} onClick={() => setDates((d) => !d)}><Calendar size={15} color={ds.gray} />{rangeLabel(shownRange[0], shownRange[1])}</button>
      <button type="button" aria-label="Later" disabled={atEnd} style={disabled(tool, atEnd)} onClick={() => step(1)}><ChevronRight size={15} /></button>
      {dates && (
        <div style={{ ...card, position: 'absolute', top: 44, left: 0, zIndex: 30, padding: 12, display: 'grid', gap: 10, width: isMobile ? '100%' : 300, boxSizing: 'border-box', boxShadow: '0 12px 30px rgba(16,24,40,.18)' }}>
          {kind === 'end-of-day' ? (
            <label style={{ fontSize: 13, fontWeight: 700 }}>Day
              <input type="date" max={today} value={shownRange[0]} style={inp} onChange={(e) => { if (e.target.value) { setDay(e.target.value); setDates(false); fresh() } }} />
            </label>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {PRESETS.map(([k, t]) => <button key={k} type="button" style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 13 }} onClick={() => { setRange(presetRange(k, today)); setDates(false); fresh() }}>{t}</button>)}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {['From', 'To'].map((label, i) => (
                  <label key={label} style={{ fontSize: 13, fontWeight: 700, minWidth: 0 }}>{label}
                    <input type="date" max={today} value={range[i]} style={{ ...inp, padding: '6px 8px' }}
                      onChange={(e) => { if (e.target.value) { setRange((r) => (i === 0 ? [e.target.value, e.target.value > r[1] ? e.target.value : r[1]] : [e.target.value < r[0] ? e.target.value : r[0], e.target.value])); fresh() } }} />
                  </label>
                ))}
              </div>
              <button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setDates(false)}>Done</button>
            </>
          )}
        </div>
      )}
    </div>
  )

  const options = sheet?.options || {}
  const filter = (key, all, list) => list?.length > 0 && (
    <select aria-label={all} value={filters[key]} onChange={(e) => { setFilters((f) => ({ ...f, [key]: e.target.value })); setOpenRows(new Set()) }} style={pick}>
      <option value="">{all}</option>{list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  )
  const customerTools = kind === 'customers' && !customer && (
    <>
      <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0, maxWidth: isMobile ? 'none' : 280 }}>
        <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 12, top: 10 }} />
        <input aria-label="Search customers" placeholder="Search name or phone" maxLength={80} value={find} onChange={(e) => setFind(e.target.value)} style={{ ...inp, minHeight: 36, paddingLeft: 36 }} />
      </div>
      <select aria-label="Sort by" value={cust.sort} onChange={(e) => setCust((c) => ({ ...c, sort: e.target.value, offset: 0 }))} style={pick}>
        {(options.sorts || [{ id: 'spent', name: 'Most spent' }]).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <select aria-label="Period" value={cust.span} onChange={(e) => { setCust((c) => ({ ...c, span: e.target.value, offset: 0 })); fresh() }} style={pick}>
        <option value="year">This year</option><option value="all">All time</option>
      </select>
    </>
  )

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 12 }}>
      <div style={{ display: 'flex' }}>{segment}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <Seg label="Report" items={KINDS.map(([id, t]) => [id, id === 'guest-balances' ? <span key={id}>{t} <span style={{ fontSize: 10.5, fontWeight: 800, color: '#fff', background: ds.teal, borderRadius: 8, padding: '1px 6px', marginLeft: 4 }}>New</span></span> : t])} value={kind} onPick={pickKind} full={isMobile} />
        {datePicker}
        {!isMobile && (
          <>
            <span style={{ flex: 1 }} />
            <button type="button" style={disabled(tool, !sheet)} disabled={!sheet} onClick={() => printHtml(printPage(sheet))}><Printer size={15} color={ds.gray} />Print</button>
            <button type="button" style={disabled(tool, !sheet || !!busy)} disabled={!sheet || !!busy} onClick={() => download('xlsx')}><Download size={15} color={ds.gray} />{busy === 'xlsx' ? 'Making…' : 'Excel'}</button>
            <button type="button" style={disabled(tool, !sheet || !!busy)} disabled={!sheet || !!busy} onClick={() => download('pdf')}><FileText size={15} color={ds.gray} />{busy === 'pdf' ? 'Making…' : 'PDF'}</button>
          </>
        )}
      </div>

      <ErrorBox>{err}</ErrorBox>
      {!sheet && !err && <div style={{ color: ds.gray, padding: 12 }}><Loading icon="reports" text="Working out your figures…" /></div>}

      {sheet && (
        <div style={{ width: '100%', maxWidth: 1040, margin: '0 auto', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0,1fr))', gap: isMobile ? 8 : 12 }}>
            {sheet.cards.map((c) => (
              <button key={c.label} type="button" onClick={() => jump(c.section)}
                style={{ ...card, padding: isMobile ? '10px 12px' : '12px 16px', textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, minWidth: 0, alignContent: 'start', display: 'grid' }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 13, color: ds.gray, fontWeight: 700 }}>{c.label}{!isMobile && <span style={{ color: ds.teal, whiteSpace: 'nowrap' }}>View ↓</span>}</span>
                <span style={{ fontSize: isMobile ? 19 : 25, fontWeight: 800, color: c.tone === 'owed' ? OWED : ds.dark, overflowWrap: 'anywhere' }}>{cellText(c.value)}</span>
                <span style={{ fontSize: 12.5, color: ds.gray }}>{c.sub}</span>
              </button>
            ))}
          </div>

          <div style={{ ...card, padding: 0, overflow: 'hidden', opacity: loading ? 0.6 : 1 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: isMobile ? '12px' : '14px 20px' }}>
              <div style={{ minWidth: 0 }}>
                {customer && <button type="button" onClick={() => { setCustomer(''); fresh() }} style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 13, marginBottom: 6 }}><ArrowLeft size={14} />Customers</button>}
                <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 700 }}>{[sheet.business, sheet.small].filter(Boolean).join(' · ')}</div>
                <h2 style={{ margin: 0, fontSize: 19 }}>{sheet.title}</h2>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'flex-end', flex: kind === 'customers' && !customer ? '1 1 380px' : 'none' }}>
                {kind === 'sales' && <>{filter('property', 'All branches', options.properties)}{filter('department', 'All departments', options.departments)}{filter('point', 'All sales points', options.points)}{filter('staff', 'All staff', options.staff)}</>}
                {kind === 'money' && <>{filter('department', 'All departments', options.departments)}{filter('method', 'All payment methods', options.methods)}</>}
                {kind === 'spending' && <>{filter('department', 'All departments', options.departments)}{filter('method', 'All paid from', options.methods)}</>}
                {kind === 'guest-balances' && (options.properties || []).length > 1 && filter('property', options.properties[0].name, options.properties.slice(1))}
                {customerTools}
                {customer && <button type="button" style={tool} onClick={() => download('pdf', 'customer', { key: customer })}><Download size={15} />Download statement</button>}
                <button type="button" style={{ ...tool, minHeight: 34 }} onClick={() => { if (allOpen) { setShut(new Set(sections.map((s) => s.id))); setOpenRows(new Set()) } else setShut(new Set()) }}>{allOpen ? 'Close all' : 'Open all'}</button>
              </div>
            </div>
            {sections.map((s) => (
              <Section key={`${current}-${s.id}-${s.rows.length}`} s={s} isMobile={isMobile} open={!closed.has(s.id)} onToggle={() => toggle(s.id)} openRows={openRows} onRow={onRow}
                onCustomer={openCustomer} onStatement={(key) => download('pdf', 'customer', { key })}
                serverPage={s.page} onPage={(offset) => { setCust((c) => ({ ...c, offset })); setOpenRows(new Set()) }} />
            ))}
            {sheet.note && <div style={{ padding: '12px 20px', fontSize: 13, color: ds.gray, borderTop: `1px solid ${ds.border}` }}>{sheet.note}</div>}
          </div>
        </div>
      )}

      {isMobile && sheet && (
        <div style={{ position: 'sticky', bottom: 'calc(10px + env(safe-area-inset-bottom))' }}>
          <button type="button" disabled={!!busy} onClick={share}
            style={disabled({ width: '100%', minHeight: 50, border: 0, borderRadius: 10, background: ds.teal, color: '#fff', fontSize: 15, fontWeight: 700, fontFamily: ds.fontDm, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer', boxShadow: '0 8px 22px rgba(36,103,227,.35)' }, !!busy)}>
            <Share2 size={17} />{busy === 'share' ? 'Making the PDF…' : 'Share as PDF'}
          </button>
        </div>
      )}
    </div>
  )
}
