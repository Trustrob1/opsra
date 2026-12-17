/** ACCOUNTS-2 — Accounts > Bills: what you owe suppliers. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Plus, ReceiptText, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnP } from '../invoices/invoiceUi'
import { expError } from '../../services/expenses.service'
import { listBills, getBillOptions } from '../../services/accounts.service'
import { ErrorBox, Pill, Stat, Pager, Chips, OWED } from './accountsUi'
import BillForm from './BillForm'
import BillDetail from './BillDetail'
import { money, shortDay } from './accountsMoney'

const PAGE = 25
const VIEWS = [['all', 'All'], ['waiting', 'Waiting approval'], ['to_pay', 'To pay'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['cancelled', 'Cancelled']]
const COLS = '58px minmax(0,1.4fr) minmax(0,1fr) minmax(0,.9fr) 92px 84px 96px 96px 20px'
const cut = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const right = { textAlign: 'right', whiteSpace: 'nowrap' }
const bills = (n) => `${n} bill${n === 1 ? '' : 's'}`

export default function BillsView({ setup, isMobile, segment, onStats, openBillId }) {
  const [view, setView] = useState('all')
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [filters, setFilters] = useState({ supplier_id: '', what: '', department: '' })
  const [suppliers, setSuppliers] = useState([])
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState(openBillId || null)         // PAIDBILL-1: opened straight from a bill row in Expenses
  const [tick, setTick] = useState(0)
  const [note, setNote] = useState('')

  useEffect(() => { getBillOptions().then((o) => setSuppliers(o.suppliers)).catch(() => {}) }, [tick])
  useEffect(() => { const t = setTimeout(() => { setDq(q.trim()); setOffset(0) }, 300); return () => clearTimeout(t) }, [q])
  useEffect(() => {
    let live = true
    listBills({ view, q: dq, ...filters, limit: PAGE, offset })
      .then((r) => { if (live) { setData(r); setErr(''); onStats(r.stats) } })
      .catch((e) => { if (live) setErr(expError(e, 'Could not load bills. Please refresh.')) })
    return () => { live = false }
  }, [view, dq, filters, offset, tick, onStats])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  const close = useCallback(() => { setAdding(false); setOpenId(null) }, [])
  const pickView = (v) => { setView(v); setOffset(0) }

  const { me } = setup
  const stats = data?.stats
  const items = data?.items || []
  const filtered = dq || view !== 'all' || filters.supplier_id || filters.what || filters.department

  const select = (k, label, options) => (
    <select aria-label={label} value={filters[k]} onChange={(e) => { setFilters((f) => ({ ...f, [k]: e.target.value })); setOffset(0) }}
      style={{ ...inp, width: 'auto', minHeight: 36, padding: '0 8px', fontSize: 13.5, fontWeight: 700, flex: isMobile ? '1 1 46%' : 'none', maxWidth: isMobile ? 'none' : 170 }}>
      {[['', label], ...options].map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  )
  const add = (style) => <button type="button" style={style} onClick={() => { setNote(''); setAdding(true) }}><Plus size={16} />Record bill</button>

  return (
    <>
      {note && <div role="status" style={{ background: ds.mint, borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{note}</div>}
      {stats && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0,1fr))' }}>
          <Stat small={isMobile} label="Owed to suppliers" value={money(stats.owed.amount)} sub={bills(stats.owed.count)} color={stats.owed.count ? OWED : undefined} />
          <Stat small={isMobile} label="Overdue" value={money(stats.overdue.amount)} sub={bills(stats.overdue.count)} color={stats.overdue.count ? OWED : undefined} />
          {!isMobile && <Stat label="Due in the next 7 days" value={money(stats.due_soon.amount)} sub={bills(stats.due_soon.count)} />}
          {!isMobile && <Stat label="Paid to suppliers this month" value={money(stats.paid_month.amount)} sub={`${stats.paid_month.count} payment${stats.paid_month.count === 1 ? '' : 's'}`} />}
        </div>
      )}
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 14px', borderBottom: `1px solid ${ds.border}` }}>
          {segment}
          <div style={{ position: 'relative', flex: 1, minWidth: isMobile ? '100%' : 220 }}>
            <Search size={17} color={ds.gray} style={{ position: 'absolute', left: 12, top: 13 }} />
            <input style={{ ...inp, paddingLeft: 36 }} placeholder="Search supplier, invoice number or amount" aria-label="Search bills" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {me.bills_record && !isMobile && add(btnP)}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: `1px solid ${ds.border}` }}>
          <Chips label="Show" options={VIEWS} value={view} onPick={pickView} counts={data?.counts} full={isMobile} />
          {select('supplier_id', 'Supplier', suppliers.map((s) => [s.id, s.name]))}
          {select('what', 'What for', [['stock', 'Stock purchase'], ...setup.categories.map((c) => [c.id, c.name])])}
          {!isMobile && select('department', 'Department', setup.departments.map((d) => [d, d]))}
        </div>
        {err && <div style={{ padding: 14 }}><ErrorBox>{err}</ErrorBox></div>}
        {!data && !err && <div style={{ padding: 24, color: ds.gray }}><Loading list /></div>}

        {!isMobile && items.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 900 }}>
              <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 14px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' }}>
                <div>Due</div><div>Supplier and bill</div><div>What for</div><div>Department</div><div style={right}>Amount</div><div style={right}>Paid</div><div style={right}>Still owed</div><div>Status</div><div />
              </div>
              {items.map((x) => (
                <button key={x.id} type="button" onClick={() => setOpenId(x.id)} aria-label={`Open bill from ${x.supplier_name}, ${money(x.amount)}`}
                  style={{ width: '100%', display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '0 14px', minHeight: 50, border: 0, borderBottom: '1px solid #EEF0F4', background: '#fff', textAlign: 'left', fontFamily: ds.fontDm, fontSize: 13.5, color: ds.dark, cursor: 'pointer' }}>
                  <span style={{ color: x.days_late ? OWED : ds.gray, fontWeight: x.days_late ? 700 : 400 }}>{x.due_date ? shortDay(x.due_date) : '—'}</span>
                  <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, ...cut }}>{x.supplier_name}</span><span style={{ display: 'block', fontSize: 12.5, color: ds.gray, ...cut }}>{[x.bill_number || 'No number', x.po_number].filter(Boolean).join(' · ')}</span></span>
                  <span style={cut}>{x.what_for}</span>
                  <span style={{ ...cut, color: ds.gray, fontSize: 13 }}>{x.department || '—'}</span>
                  <span style={right}>{money(x.amount)}</span>
                  <span style={{ ...right, color: ds.gray }}>{x.paid ? money(x.paid) : '—'}</span>
                  <b style={{ ...right, color: x.owed ? OWED : ds.gray }}>{x.owed ? money(x.owed) : '—'}</b>
                  <span><Pill state={x.state} /></span>
                  <span title={x.has_photo ? 'Invoice photo attached' : 'No photo'}><ReceiptText size={16} color={x.has_photo ? ds.teal : '#C9CFD9'} /></span>
                </button>
              ))}
            </div>
          </div>
        )}

        {isMobile && items.map((x) => (
          <button key={x.id} type="button" onClick={() => setOpenId(x.id)}
            style={{ width: '100%', display: 'grid', gap: 5, padding: '12px 14px', border: 0, borderBottom: '1px solid #EEF0F4', background: '#fff', textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><b style={{ fontSize: 14.5, minWidth: 0 }}>{x.supplier_name}</b><b style={{ fontSize: 14.5, whiteSpace: 'nowrap', color: x.owed ? OWED : ds.dark }}>{money(x.owed || x.amount)}</b></span>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}><span style={{ fontSize: 12.5, color: ds.gray }}>{x.due_date ? `Due ${shortDay(x.due_date)} · ` : ''}{x.what_for}</span><Pill state={x.state} /></span>
          </button>
        ))}
        {data && items.length === 0 && (
          <div style={{ padding: '36px 16px', textAlign: 'center', color: ds.gray, fontSize: 14.5 }}>{filtered ? 'Nothing matches. Try another search or filter.' : 'No supplier bills yet.'}</div>
        )}
        <Pager offset={offset} size={PAGE} total={data?.total || 0} onPage={setOffset} />
      </div>

      {me.bills_record && isMobile && (
        <div style={{ position: 'sticky', bottom: 'calc(10px + env(safe-area-inset-bottom))' }}>
          {add({ ...btnP, width: '100%', minHeight: 52, fontSize: 16, boxShadow: '0 8px 22px rgba(36,103,227,.35)' })}
        </div>
      )}

      {adding && <BillForm setup={setup} isMobile={isMobile} onClose={close}
        onSaved={(x) => { setAdding(false); setNote(x.state === 'waiting' ? 'Bill sent for approval.' : 'Bill saved.'); setOffset(0); reload() }} />}
      {openId && <BillDetail id={openId} setup={setup} isMobile={isMobile} onClose={close} onChanged={reload} />}
    </>
  )
}
