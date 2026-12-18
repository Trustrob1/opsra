/**
 * frontend/src/modules/accounts/AccountsModule.jsx
 * ACCOUNTS-1/2 — Accounts: expenses, supplier bills, cash (petty cash and bank deposits) and settings.
 * The server decides who may do what; the tabs shown follow the same permissions.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readMemory, writeMemory } from '../../utils/screenCache'   // SCREEN-SPEED-2
import { BarChart3, ChevronLeft, ChevronRight, Download, FileText, Plus, ReceiptText, Search, Settings, Wallet } from 'lucide-react'
import { ds } from '../../utils/ds'
import { NavSections } from '../../components/navSections'   // NAV-3
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { getExpenseSetup, listExpenses, exportExpenses, expError } from '../../services/expenses.service'
import { listBills } from '../../services/accounts.service'
import { ErrorBox, Pill, Stat, OWED } from './accountsUi'
import BillsView from './BillsView'
import CashView from './CashView'
import ExpenseForm from './ExpenseForm'
import ExpenseDetail from './ExpenseDetail'
import AccountSettings from './AccountSettings'
import ReportsView from './ReportsView'
import { peekNav } from '../hospitality/hospNav'
import RecurringView from './RecurringView'
import { money, shortDay, pageText } from './accountsMoney'

const PAGE = 25
const MONTHS = [['this', 'This month'], ['last', 'Last month'], ['all', 'All time']]
const SOURCES = [['all', 'Source: All'], ['expenses', 'Recorded here'], ['bills', 'From bills']]
const VIEWS = [['all', 'All'], ['waiting', 'Waiting approval'], ['to_pay', 'To pay'], ['paid', 'Paid'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled']]
const COLS = '62px minmax(0,1.7fr) minmax(0,1.1fr) minmax(0,.9fr) minmax(0,.8fr) minmax(0,.9fr) 100px 90px 22px'
const cut = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

const BillTag = () => <span style={{ marginLeft: 6, padding: '2px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 800, background: '#EAF1FF', color: '#1F3C88', verticalAlign: 1 }}>Bill</span>

const many = (n) => `${n} expense${n === 1 ? '' : 's'}`

export default function AccountsModule() {
  const isMobile = useIsMobile()
  const [setup, setSetup] = useState(() => readMemory('acct-setup'))
  const [fatal, setFatal] = useState('')
  const [picked, setTab] = useState(() => peekNav('accounts')?.tab || '')   // GUEST-BAL-1: a link from the hotel report opens Reports
  const [billStats, setBillStats] = useState(() => readMemory('acct-bill-stats'))
  const [view, setView] = useState('all')
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [filters, setFilters] = useState({ month: 'this', category_id: '', department: '', paid_from: '', source: 'all' })
  const [billToOpen, setBillToOpen] = useState(null)       // PAIDBILL-1: a bill row in this list opens that bill on the Bills tab
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState(() => readMemory('acct-expenses'))
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState(null)
  const [tick, setTick] = useState(0)
  const [note, setNote] = useState('')
  const [sub, setSub] = useState('list')                   // ACCOUNTS-3: 'list' | 'repeat'
  const [repeatCount, setRepeatCount] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => { getExpenseSetup().then((s) => { setSetup(s); writeMemory('acct-setup', s) }).catch((e) => setFatal(expError(e, 'Could not load Accounts. Please refresh.'))) }, [])
  const can = setup?.me
  const seesExpenses = !!can && (can.record || can.view_all)
  const seesBills = !!can && (can.bills_view || can.approve)
  useEffect(() => { if (seesBills) listBills({ limit: 1 }).then((r) => { setBillStats(r.stats); writeMemory('acct-bill-stats', r.stats) }).catch(() => {}) }, [seesBills])
  useEffect(() => { const t = setTimeout(() => { setDq(q.trim()); setOffset(0) }, 300); return () => clearTimeout(t) }, [q])
  useEffect(() => {
    if (!seesExpenses) return undefined
    let live = true
    listExpenses({ view, q: dq, ...filters, limit: PAGE, offset })
      .then((r) => {
        if (!live) return
        setData(r); setErr('')
        if (view === 'all' && !dq && !offset && filters.month === 'this' && !filters.category_id && !filters.department && !filters.paid_from && filters.source === 'all') writeMemory('acct-expenses', r)
      })
      .catch((e) => { if (live) setErr(expError(e, 'Could not load expenses. Please refresh.')) })
    return () => { live = false }
  }, [seesExpenses, view, dq, filters, offset, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  const openRow = (x) => { if (x.kind !== 'bill') setOpenId(x.id); else if (seesBills) { setBillToOpen(x.bill_id); setTab('bills') } }      // a paid bill is changed on the bill
  const close = useCallback(() => { setAdding(false); setOpenId(null) }, [])
  const pickView = (v) => { setView(v); setOffset(0) }
  const download = () => {
    setSaving(true); setErr('')
    exportExpenses({ view, q: dq, ...filters })
      .then((blob) => {
        const url = URL.createObjectURL(blob); const a = document.createElement('a')
        a.href = url; a.download = `expenses-${setup.today}.xlsx`; document.body.appendChild(a); a.click(); a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
      })
      .catch(() => setErr('The file could not be made. Please try again.'))
      .finally(() => setSaving(false))
  }
  const pick = (k) => (e) => { setFilters((f) => ({ ...f, [k]: e.target.value })); setOffset(0) }

  if (fatal && !setup) return <div style={{ padding: 24, fontFamily: ds.fontDm }}><div style={{ ...card, color: ds.gray }}>{fatal}</div></div>
  if (!setup) return <div style={{ padding: 24, fontFamily: ds.fontDm, color: ds.gray }}><Loading icon="accounts" text="Opening Accounts…" /></div>

  const { me } = setup
  const stats = data?.stats
  const counts = data?.counts || {}
  const items = data?.items || []
  const total = data?.total || 0
  const today = new Date(`${setup.today}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const tabs = [...(seesExpenses ? [['expenses', 'Expenses', ReceiptText]] : []), ...(seesBills ? [['bills', 'Bills', FileText]] : []),
    ...(me.cash_view ? [['cash', 'Cash', Wallet]] : []), ...(me.reports ? [['reports', 'Reports', BarChart3]] : []), ...(me.settings ? [['settings', 'Settings', Settings]] : [])]
  const tab = tabs.some(([id]) => id === picked) ? picked : tabs[0]?.[0]

  const navSections = <NavSections value={tab} onChange={(id) => { setBillToOpen(null); setTab(id) }}
    groups={[{ items: tabs.map(([id, label, icon]) => ({ key: id, label, icon,
      n: id === 'expenses' ? (me.approve ? stats?.waiting.count : 0) : id === 'bills' ? (billStats?.overdue.count || 0) + (me.approve ? billStats?.waiting || 0 : 0) : 0 })) }]} />
  const segment = isMobile && tabs.length > 1 && (
    <div role="tablist" style={{ display: 'flex', gap: 2, padding: 3, background: '#EEF0F4', borderRadius: 10, flex: isMobile ? '1 1 100%' : 'none', minWidth: 0 }}>
      {tabs.map(([id, label, icon]) => {
        const Icon = icon
        const on = tab === id
        const badge = id === 'expenses' ? (me.approve ? stats?.waiting.count : 0) : id === 'bills' ? (billStats?.overdue.count || 0) + (me.approve ? billStats?.waiting || 0 : 0) : 0
        return (
          <button key={id} type="button" role="tab" aria-selected={on} onClick={() => { setBillToOpen(null); setTab(id) }}
            style={{ flex: isMobile ? 1 : 'none', minHeight: 36, padding: isMobile ? '0 6px' : '0 14px', border: 0, borderRadius: 7, background: on ? '#fff' : 'transparent', boxShadow: on ? '0 1px 2px rgba(16,24,40,.12)' : 'none', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, color: on ? ds.dark : ds.gray, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
            {!isMobile && <Icon size={15} />}{label}
            {badge > 0 && <span style={{ background: '#B54708', color: '#fff', borderRadius: 999, minWidth: 18, height: 18, padding: '0 4px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{badge}</span>}
          </button>
        )
      })}
    </div>
  )

  const search = (
    <div style={{ position: 'relative', flex: 1, minWidth: isMobile ? '100%' : 220 }}>
      <Search size={17} color={ds.gray} style={{ position: 'absolute', left: 12, top: 13 }} />
      <input style={{ ...inp, paddingLeft: 36 }} placeholder="Search what, who was paid or amount" aria-label="Search expenses" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} />
    </div>
  )

  const select = (k, label, options) => (
    <select aria-label={label} value={filters[k]} onChange={pick(k)} style={{ ...inp, width: k === 'source' && !isMobile ? 128 : 'auto', minHeight: 36, padding: '0 8px', fontSize: 13.5, fontWeight: 700, flex: isMobile ? '1 1 46%' : 'none', minWidth: 0, maxWidth: isMobile ? 'none' : 170 }}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  )
  const dropdowns = (
    <>
      {select('source', 'Source', SOURCES)}
      {select('month', 'When', MONTHS)}
      {select('category_id', 'Category', [['', 'Category'], ...setup.categories.map((c) => [c.id, c.name])])}
      {select('department', 'Department', [['', 'Department'], ...setup.departments.map((d) => [d, d])])}
      {select('paid_from', 'Paid from', [['', 'Paid from'], ['till_cash', 'Till cash'], ['petty_cash', 'Petty cash'], ['bank_transfer', 'Bank transfer'], ['card', 'Card'], ['none', 'Not paid yet']])}
    </>
  )

  const chips = (
    <div style={{ display: 'flex', gap: 2, flex: isMobile ? '1 1 100%' : '1 1 450px', minWidth: 0, overflowX: 'auto' }}>
      {VIEWS.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={view === id} onClick={() => pickView(id)}
          style={{ minHeight: 34, padding: '0 8px', border: 0, borderRadius: 8, background: view === id ? ds.mint : 'transparent', color: view === id ? ds.tealDark : ds.gray, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer' }}>
          {label} <span style={{ fontWeight: 600 }}>{counts[id] ?? ''}</span>
        </button>
      ))}
    </div>
  )

  const sees_repeat = !!me.approve || !!me.settings || !!me.view_all
  const switcher = tab === 'expenses' && sees_repeat && (
    <div style={{ display: 'flex', gap: 2, background: '#F1F3F7', borderRadius: 10, padding: 3 }}>
      {[['list', 'Expenses'], ['repeat', `Repeating${repeatCount ? ` (${repeatCount})` : ''}`]].map(([id, label]) => (
        <button key={id} type="button" aria-pressed={sub === id} onClick={() => setSub(id)}
          style={{ minHeight: 34, padding: '0 12px', border: 0, borderRadius: 8, background: sub === id ? '#fff' : 'transparent', fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, color: sub === id ? ds.dark : ds.gray, cursor: 'pointer' }}>{label}</button>
      ))}
    </div>
  )

  const empty = data && items.length === 0 && (
    <div style={{ padding: '36px 16px', textAlign: 'center', color: ds.gray, fontSize: 14.5 }}>
      {dq || view !== 'all' || filters.category_id || filters.department || filters.paid_from || filters.source !== 'all' ? 'Nothing matches. Try another search or filter.' : filters.month === 'this' ? 'No expenses this month yet.' : 'No expenses yet.'}
    </div>
  )

  const pager = total > 0 && (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 14px', fontSize: 13, color: ds.gray }}>
      <span>{pageText(offset, PAGE, total)}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button type="button" aria-label="Previous page" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} style={disabled({ ...btnG, minHeight: 34 }, offset === 0)}><ChevronLeft size={16} /></button>
        Page {Math.floor(offset / PAGE) + 1} of {Math.max(1, Math.ceil(total / PAGE))}
        <button type="button" aria-label="Next page" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)} style={disabled({ ...btnG, minHeight: 34 }, offset + PAGE >= total)}><ChevronRight size={16} /></button>
      </span>
    </div>
  )

  return (
    <div style={{ padding: 'clamp(12px, 2.5vw, 28px)', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 14, fontFamily: ds.fontDm, color: ds.dark, alignContent: 'start' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>Accounts</h1>
        <span style={{ fontSize: 14, color: ds.gray }}>{today}{setup.business ? ` · ${setup.business}` : ''}</span>
      </div>

      {note && <div role="status" style={{ background: ds.mint, borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{note}</div>}

      {tab === 'expenses' && stats && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0,1fr))' }}>
          <Stat small={isMobile} label="Spent this month" value={money(stats.month.amount)} sub={`1 to ${shortDay(setup.today)}, with bills`} />
          {!isMobile && <Stat label="Waiting for approval" value={money(stats.waiting.amount)} sub={many(stats.waiting.count)} />}
          <Stat small={isMobile} label="Not yet paid" value={money(stats.to_pay.amount)} sub={many(stats.to_pay.count)} color={stats.to_pay.count ? OWED : undefined} />
          {!isMobile && <Stat label="Paid from the till today" value={money(stats.till_today.amount)} sub="comes off day close" />}
        </div>
      )}

      {navSections}
      {tab === 'settings' && me.settings ? (
        <>
          <div style={{ display: 'flex' }}>{segment}</div>
          <AccountSettings setup={setup} isMobile={isMobile} onSaved={(s) => { setSetup(s); reload() }} onCategories={(categories) => { setSetup((s) => ({ ...s, categories, departments: [...new Set([...s.departments, ...categories.map((c) => c.department)])] })); reload() }} />
        </>
      ) : tab === 'bills' ? (
        <BillsView key={billToOpen || 'list'} setup={setup} isMobile={isMobile} segment={segment} onStats={setBillStats} openBillId={billToOpen} />
      ) : tab === 'cash' ? (
        <CashView setup={setup} isMobile={isMobile} segment={segment} />
      ) : tab === 'reports' ? (
        <ReportsView setup={setup} isMobile={isMobile} segment={segment} />
      ) : sub === 'repeat' && sees_repeat ? (
        <RecurringView setup={setup} isMobile={isMobile} segment={segment} switcher={switcher} onCount={setRepeatCount} />
      ) : (
        <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 14px', borderBottom: `1px solid ${ds.border}` }}>
            {segment}{switcher}{search}
            {me.view_all && <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={saving} aria-label="Download to Excel" onClick={download}><Download size={16} />{isMobile ? '' : saving ? 'Preparing…' : 'Excel'}</button>}
            {me.record && !isMobile && <button type="button" style={btnP} onClick={() => { setNote(''); setAdding(true) }}><Plus size={16} />Record expense</button>}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: `1px solid ${ds.border}` }}>
            {chips}{isMobile ? <>{select('source', 'Source', SOURCES)}{select('month', 'When', MONTHS)}</> : dropdowns}
          </div>
          {err && <div style={{ padding: 14 }}><ErrorBox>{err}</ErrorBox></div>}
          {!data && !err && <div style={{ padding: 24, color: ds.gray }}><Loading list /></div>}

          {!isMobile && items.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <div style={{ minWidth: 860 }}>
                <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 14px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' }}>
                  <div>Date</div><div>What and who was paid</div><div>Category</div><div>Department</div><div>By</div><div>Paid from</div><div style={{ textAlign: 'right' }}>Amount</div><div>Status</div><div />
                </div>
                {items.map((x) => (
                  <button key={x.id} type="button" onClick={() => openRow(x)} aria-label={`Open ${x.kind === 'bill' ? 'bill payment' : x.code}, ${x.description}, ${money(x.amount)}`}
                    style={{ width: '100%', display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '0 14px', minHeight: 50, border: 0, borderBottom: '1px solid #EEF0F4', background: '#fff', textAlign: 'left', fontFamily: ds.fontDm, fontSize: 13.5, color: ds.dark, cursor: 'pointer' }}>
                    <span style={{ color: ds.gray }}>{shortDay(x.spent_on)}</span>
                    <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, ...cut }}>{x.description}{x.kind === 'bill' && <BillTag />}</span><span style={{ display: 'block', fontSize: 12.5, color: ds.gray, ...cut }}>{x.paid_to || x.code}</span></span>
                    <span style={cut}>{x.category}</span>
                    <span style={{ ...cut, color: ds.gray, fontSize: 13 }}>{x.department}</span>
                    <span style={cut}>{x.by}</span>
                    <span style={{ ...cut, color: x.paid_from ? ds.dark : OWED }}>{x.paid_from_label}</span>
                    <b style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{money(x.amount)}</b>
                    <span><Pill state={x.state} /></span>
                    <span title={x.has_receipt ? 'Receipt attached' : 'No receipt'}><ReceiptText size={16} color={x.has_receipt ? ds.teal : '#C9CFD9'} /></span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {isMobile && items.map((x) => (
            <button key={x.id} type="button" onClick={() => openRow(x)}
              style={{ width: '100%', display: 'grid', gap: 4, padding: '12px 14px', border: 0, borderBottom: '1px solid #EEF0F4', background: '#fff', textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer' }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><b style={{ fontSize: 14.5, minWidth: 0 }}>{x.description}{x.kind === 'bill' && <BillTag />}</b><b style={{ fontSize: 14.5, whiteSpace: 'nowrap' }}>{money(x.amount)}</b></span>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}><span style={{ fontSize: 12.5, color: ds.gray }}>{shortDay(x.spent_on)} · {x.category}</span><Pill state={x.state} /></span>
            </button>
          ))}
          {empty}
          {pager}
        </div>
      )}

      {me.record && isMobile && tab === 'expenses' && (
        <div style={{ position: 'sticky', bottom: 'calc(10px + env(safe-area-inset-bottom))' }}>
          <button type="button" style={{ ...btnP, width: '100%', minHeight: 52, fontSize: 16, boxShadow: '0 8px 22px rgba(36,103,227,.35)' }} onClick={() => { setNote(''); setAdding(true) }}><Plus size={18} />Record expense</button>
        </div>
      )}

      {adding && <ExpenseForm setup={setup} isMobile={isMobile} onClose={close}
        onSaved={(x) => { setAdding(false); setNote(x.state === 'waiting' ? `${x.code} sent for approval.` : `${x.code} saved.`); setOffset(0); reload() }} />}
      {openId && <ExpenseDetail id={openId} setup={setup} isMobile={isMobile} onClose={close} onChanged={reload} />}
    </div>
  )
}
