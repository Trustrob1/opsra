/** HR-1 — everyone who works here, with or without a login. */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { ChevronRight, Plus, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP } from '../invoices/invoiceUi'
import { ErrorBox, Pager, Chips } from '../accounts/accountsUi'
import { listStaff, hrError } from '../../services/hr.service'
import { standing, loginText } from './hrLogic'
import { Tag, Face } from './hrUi'
import StaffForm from './StaffForm'

const PAGE = 25
const VIEWS = [['all', 'Working'], ['no_login', 'No login'], ['no_department', 'No department'], ['inactive', 'Left or suspended']]
const COLS = 'minmax(0,1.8fr) minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr) 100px 22px'
const cut = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

export default function StaffList({ setup, filters, setFilters, onOpen, onChanged, segment }) {
  const isMobile = useIsMobile()
  const { view, department_id, offset } = filters
  const [q, setQ] = useState(filters.q)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === q.trim() ? f : { ...f, q: q.trim(), offset: 0 })), 300)
    return () => clearTimeout(t)
  }, [q, setFilters])
  useEffect(() => {
    let live = true
    listStaff({ view, q: filters.q, department_id, limit: PAGE, offset })
      .then((r) => { if (live) { setData(r); setErr('') } })
      .catch((e) => { if (live) setErr(hrError(e, 'Could not load the staff list.')) })
    return () => { live = false }
  }, [view, filters.q, department_id, offset, tick])

  const items = data?.items || []
  const tag = (c) => { const [words, tone] = standing(c); return <Tag tone={tone}>{words}</Tag> }

  return (
    <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: `1px solid ${ds.border}` }}>
        {segment}
        <div style={{ position: 'relative', flex: 1, minWidth: isMobile ? '100%' : 220 }}>
          <Search size={17} color={ds.gray} style={{ position: 'absolute', left: 12, top: 13 }} />
          <input style={{ ...inp, paddingLeft: 36 }} placeholder="Search name, phone or job title" aria-label="Search staff" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select aria-label="Department" style={{ ...inp, width: 'auto', maxWidth: isMobile ? 'none' : 210, flex: isMobile ? 1 : 'none' }} value={department_id}
          onChange={(e) => setFilters((f) => ({ ...f, department_id: e.target.value, offset: 0 }))}>
          <option value="">All departments</option>
          {setup.departments.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <button type="button" style={btnP} onClick={() => setAdding(true)}><Plus size={16} />Add staff</button>
      </div>
      <div style={{ display: 'flex', padding: '8px 14px', borderBottom: `1px solid ${ds.border}` }}>
        <Chips label="Show" options={VIEWS} value={view} counts={data?.counts} onPick={(v) => setFilters((f) => ({ ...f, view: v, offset: 0 }))} />
      </div>
      {err && <div style={{ padding: 14 }}><ErrorBox>{err}</ErrorBox></div>}
      {!data && !err && <div style={{ padding: 24, color: ds.gray }}><Loading list /></div>}

      {!isMobile && items.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 720 }}>
            <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 14px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' }}>
              <div>Name</div><div>Department</div><div>Phone</div><div>Opsra login</div><div>Status</div><div />
            </div>
            {items.map((c) => (
              <button key={c.id} type="button" onClick={() => onOpen(c.id)} aria-label={`Open ${c.full_name}`}
                style={{ width: '100%', display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '0 14px', minHeight: 56, border: 0, borderBottom: '1px solid #EEF0F4', background: '#fff', textAlign: 'left', fontFamily: ds.fontDm, fontSize: 13.5, color: ds.dark, cursor: 'pointer' }}>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}><Face name={c.full_name} />
                  <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, ...cut }}>{c.full_name}</span><span style={{ display: 'block', fontSize: 12.5, color: ds.gray, ...cut }}>{c.job_title || ''}</span></span></span>
                <span style={cut}>{c.department || <span style={{ color: ds.gray }}>Not set</span>}</span>
                <span style={cut}>{c.phone || '—'}</span>
                <span style={{ color: c.login === 'on' ? ds.dark : ds.gray }}>{loginText(c.login)}</span>
                <span>{tag(c)}</span>
                <ChevronRight size={16} color={ds.gray} />
              </button>
            ))}
          </div>
        </div>
      )}
      {isMobile && items.map((c) => (
        <button key={c.id} type="button" onClick={() => onOpen(c.id)}
          style={{ width: '100%', display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px', border: 0, borderBottom: '1px solid #EEF0F4', background: '#fff', textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer' }}>
          <Face name={c.full_name} size={38} />
          <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 14.5, ...cut }}>{c.full_name}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray, ...cut }}>{[c.job_title, c.department].filter(Boolean).join(' · ') || loginText(c.login)}</span></span>
          {c.status !== 'active' || c.leaving_on ? tag(c) : null}
          <ChevronRight size={16} color={ds.gray} />
        </button>
      ))}
      {data && !items.length && <div style={{ padding: '36px 16px', textAlign: 'center', color: ds.gray, fontSize: 14.5 }}>{filters.q || department_id || view !== 'all' ? 'Nobody matches. Try another search or filter.' : 'No staff yet. Add the first person.'}</div>}
      <Pager offset={offset} size={PAGE} total={data?.total || 0} onPage={(o) => setFilters((f) => ({ ...f, offset: o }))} />
      {adding && <StaffForm setup={setup} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setTick((t) => t + 1); onChanged() }} />}
    </div>
  )
}
