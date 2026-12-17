/** HR-4 — salary advances. Only the owner and managers get this tab (the server checks too). */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Download, Plus, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled, nairaShort, todayYmd } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox, Stat, Pager, Chips, Choices, OWED } from '../accounts/accountsUi'
import { getAdvances, exportAdvances, advanceStep, askAdvance, listStaff, hrError } from '../../services/hr.service'
import { monthWord, monthsFrom, listWords, instalment, amountOf, advanceTag, addMonths, day } from './hrLogic'
import { Tag, Face, Row, Empty } from './hrUi'

const PAGE = 15
const COLS = 'minmax(170px,1.6fr) repeat(4, minmax(80px,1fr)) minmax(130px,1.1fr)'
const red = { color: OWED }
const INTO = { petty_cash: 'Petty cash box', till_cash: 'Till cash', bank: 'Bank' }
const intoOptions = (data) => [['petty_cash', data.petty_cash_on], ['till_cash', data.till_cash_on], ['bank', true]].filter((x) => x[1]).map(([key]) => ({ key, label: INTO[key] }))
const small = { ...btnG, minHeight: 34, fontSize: 13 }

/** A drawer that sends one thing and shows the server's answer if it says no. */
function Send({ title, label, off, send, onClose, onSaved, children, second }) {
  const isMobile = useIsMobile()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const go = (fn) => { setBusy(true); setErr(''); fn().then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) }) }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={title}
      footer={<>
        {second && <button type="button" disabled={busy} style={disabled({ ...btnG, flex: 1, minHeight: 46, color: '#B42318' }, busy)} onClick={() => go(second.send)}>{second.label}</button>}
        <button type="button" disabled={busy || off} style={disabled({ ...btnP, flex: 1, minHeight: 46 }, busy || off)} onClick={() => go(send)}>{busy ? 'Saving…' : label}</button>
      </>}>
      <ErrorBox>{err}</ErrorBox>
      {children}
    </Panel>
  )
}

const Who = ({ a }) => (
  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Face name={a.name} />
    <span><b style={{ display: 'block' }}>{a.name}</b><span style={{ fontSize: 12.5, color: ds.gray }}>{a.job_title || ''}</span></span></div>
)

function Terms({ f, setF, month }) {
  const amount = amountOf(f.amount)
  const months = monthsFrom(f.first_month, f.months)
  return (
    <>
      <Field label="Amount"><input style={inp} inputMode="decimal" placeholder="₦" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
      <Choices label="Months to pay back" options={[1, 2, 3, 4, 5, 6].map((n) => ({ key: n, label: String(n) }))} value={f.months} onChange={(n) => setF({ ...f, months: n })} />
      <Field label="First taken from"><select style={inp} value={f.first_month} onChange={(e) => setF({ ...f, first_month: e.target.value })}>
        {[0, 1, 2].map((n) => <option key={n} value={addMonths(month, n)}>{monthWord(addMonths(month, n))} salary</option>)}
      </select></Field>
      {amount > 0 && <div style={{ fontSize: 13.5 }}><b>{f.months === 1 ? nairaShort(amount) : `${nairaShort(instalment(amount, f.months))} a month`}</b>: {listWords(months.map(monthWord))}.</div>}
    </>
  )
}

function Decide({ a, month, onClose, onSaved }) {
  const [f, setF] = useState({ amount: String(a.amount), months: a.months, first_month: a.first_month < month ? month : a.first_month, note: '' })
  return (
    <Send title="Advance request" label="Approve" onClose={onClose} onSaved={onSaved} off={!amountOf(f.amount)}
      send={() => advanceStep(a.id, 'decide', { approve: true, amount: amountOf(f.amount), months: f.months, first_month: f.first_month, note: f.note || null })}
      second={{ label: 'Decline', send: () => advanceStep(a.id, 'decide', { approve: false, note: f.note || null }) }}>
      <div style={{ fontSize: 12.5, color: ds.gray }}>Only the owner and managers see this.</div>
      <Who a={a} />
      <div style={{ background: '#F6F7FA', borderRadius: 10, padding: '10px 12px', fontSize: 13.5 }}>“{a.reason}”<span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Asked {day(a.asked_on)}{a.asked_name !== a.name ? ` · recorded by ${a.asked_name}` : ''}</span></div>
      {(a.already_owes > 0 || a.advances_year > 0) && (
        <div style={{ background: '#FDECEC', color: '#9B2C2C', borderRadius: 10, padding: '10px 12px', fontSize: 13.5, fontWeight: 600 }}>
          {a.already_owes > 0 && <b style={{ display: 'block' }}>Already owes {nairaShort(a.already_owes)} on an earlier advance</b>}
          {a.already_owes > 0 && `With this one: ${nairaShort(a.already_owes + amountOf(f.amount))} · `}{a.advances_year} advance{a.advances_year === 1 ? '' : 's'} in the last 12 months
        </div>
      )}
      <Terms f={f} setF={setF} month={month} />
      <Field label="Note to them (needed if you decline)"><input style={inp} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Send>
  )
}

function Pay({ a, data, onClose, onSaved }) {
  const [f, setF] = useState({ paid_from: data.petty_cash_on ? 'petty_cash' : 'bank', on: todayYmd() })
  return (
    <Send title="Pay out advance" label="Mark as paid" onClose={onClose} onSaved={onSaved} send={() => advanceStep(a.id, 'pay', f)}
      second={{ label: 'Cancel advance', send: () => advanceStep(a.id, 'cancel') }}>
      <Who a={a} />
      <div style={{ fontSize: 26, fontWeight: 800 }}>{nairaShort(a.amount)}</div>
      <Choices label="Paid from" options={intoOptions(data)} value={f.paid_from} onChange={(v) => setF({ ...f, paid_from: v })} />
      <Field label="Date paid"><input type="date" style={inp} max={todayYmd()} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /></Field>
      {f.paid_from === 'petty_cash' && data.petty_balance !== null && (
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>Petty cash: {nairaShort(data.petty_balance)} now, <span style={data.petty_balance < a.amount ? red : undefined}>{nairaShort(data.petty_balance - a.amount)}</span> after</div>
      )}
      <div style={{ fontSize: 12.5, color: ds.gray }}>Till cash comes off that day’s end of day. Bank transfers leave the boxes unchanged.</div>
      <div style={{ background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '9px 12px', fontSize: 13.5 }}>This is not counted as an expense. It shows as money staff owe you.</div>
    </Send>
  )
}

function CashBack({ a, data, onClose, onSaved }) {
  const [f, setF] = useState({ amount: String(a.next?.amount || a.left), into: data.till_cash_on ? 'till_cash' : 'bank', on: todayYmd() })
  const amount = amountOf(f.amount)
  return (
    <Send title="Paid back in cash" label="Save" onClose={onClose} onSaved={onSaved} off={!amount || amount > a.left}
      send={() => advanceStep(a.id, 'repay', { how: 'cash', amount, into: f.into, on: f.on })}>
      <Who a={a} />
      <div style={{ fontSize: 13.5 }}>Owes <b style={red}>{nairaShort(a.left)}</b>{a.next && <> · {monthWord(a.next.month)} instalment is {nairaShort(a.next.amount)}</>}</div>
      <Field label="Amount received"><input style={inp} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
      <Choices label="Money went into" options={intoOptions(data)} value={f.into} onChange={(v) => setF({ ...f, into: v })} />
      <Field label="Date"><input type="date" style={inp} max={todayYmd()} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /></Field>
      <div style={{ fontSize: 12.5, color: ds.gray }}>Paying more than one month shortens the plan. It can’t be more than what is owed.</div>
    </Send>
  )
}

function Skip({ a, onClose, onSaved }) {
  const [note, setNote] = useState('')
  return (
    <Send title={`Skip ${monthWord(a.next.month)}`} label="Skip this month" onClose={onClose} onSaved={onSaved} off={!note.trim()}
      send={() => advanceStep(a.id, 'repay', { how: 'skip', note: note.trim() })}>
      <Who a={a} />
      <div style={{ fontSize: 13.5 }}>{nairaShort(a.next.amount)} is not taken this month. It moves to the end of the plan.</div>
      <Field label="Why?"><input style={inp} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Send>
  )
}

function New({ month, onClose, onSaved }) {
  const [typed, setTyped] = useState('')
  const [people, setPeople] = useState([])
  const [person, setPerson] = useState(null)
  const [f, setF] = useState({ amount: '', months: 1, first_month: month, reason: '' })
  useEffect(() => {
    let live = true
    const t = setTimeout(() => { listStaff({ q: typed, limit: 8 }).then((r) => { if (live) setPeople(r.items) }).catch(() => {}) }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [typed])
  return (
    <Send title="New advance" label="Record request" onClose={onClose} onSaved={onSaved} off={!person || !amountOf(f.amount) || !f.reason.trim()}
      send={() => askAdvance({ staff_id: person.id, amount: amountOf(f.amount), months: f.months, first_month: f.first_month, reason: f.reason.trim() })}>
      <div style={{ fontSize: 12.5, color: ds.gray }}>For someone who can’t ask on their own phone. It then waits to be approved.</div>
      {person ? (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}><Who a={{ name: person.full_name, job_title: person.job_title }} /><button type="button" style={small} onClick={() => setPerson(null)}>Change</button></div>
      ) : (
        <>
          <Field label="Who?"><input style={inp} placeholder="Search a person" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
          <div style={{ border: `1px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden' }}>
            {people.map((p) => <button key={p.id} type="button" onClick={() => setPerson(p)} style={{ display: 'block', width: '100%', textAlign: 'left', minHeight: 42, padding: '6px 12px', border: 0, borderBottom: '1px solid #EEF0F4', background: '#fff', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, color: ds.dark }}><b>{p.full_name}</b> <span style={{ color: ds.gray }}>{p.job_title || ''}</span></button>)}
            {!people.length && <Empty>Nobody found.</Empty>}
          </div>
        </>
      )}
      <Terms f={f} setF={setF} month={month} />
      <Field label="What is it for?"><input style={inp} maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
    </Send>
  )
}

const happened = (e) => {
  if (e.state === 'salary') return `Taken from salary · ${day(e.on)}${e.by ? `, by ${e.by}` : ''}`
  if (e.state === 'cash') return `Paid in cash into ${(INTO[e.into] || '').toLowerCase()} · ${day(e.on)}${e.by ? `, by ${e.by}` : ''}`
  if (e.state === 'skipped') return `Skipped: “${e.note}”`
  return 'Due'
}

function Detail({ a, act, run, busy }) {
  const first = a.plan.findIndex((e) => e.state === 'due')
  const started = a.plan.some((e) => e.state !== 'due')
  return (
    <div style={{ background: '#FAFBFC', borderBottom: `1px solid ${ds.border}` }}>
      <Row wrap><span style={{ color: ds.gray }}>“{a.reason}”{a.decided_name ? ` · ${a.status === 'declined' ? 'declined' : 'approved'} by ${a.decided_name}` : ''}{a.decide_note ? `: ${a.decide_note}` : ''}</span>
        {a.paid_on && <span style={{ color: ds.gray }}>Paid {day(a.paid_on)} from {(INTO[a.paid_from] || '').toLowerCase()}</span>}</Row>
      {['paid', 'finished'].includes(a.status) && a.plan.map((e, i) => (
        <Row key={i} wrap>
          <b style={{ width: 96, flex: 'none' }}>{monthWord(e.month)}</b>
          <b style={{ width: 80, flex: 'none' }}>{nairaShort(e.amount)}</b>
          <span style={{ flex: '1 1 180px', color: e.state === 'due' ? ds.gray : ds.dark, minWidth: 0 }}>{happened(e)}</span>
          {i === first && a.status === 'paid' && (
            <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" disabled={busy} style={disabled({ ...btnP, minHeight: 34, fontSize: 13 }, busy)} onClick={() => { if (window.confirm(`${nairaShort(e.amount)} was taken from ${a.name}’s ${monthWord(e.month)} salary?`)) run(advanceStep(a.id, 'repay', { how: 'salary' })) }}>Taken from salary</button>
              <button type="button" style={small} onClick={() => act('cash', a)}>Paid in cash</button>
              <button type="button" style={small} onClick={() => act('skip', a)}>Skip</button>
            </span>
          )}
        </Row>
      ))}
      {(a.status === 'approved' || a.status === 'waiting') && (
        <Row wrap><span style={{ color: ds.gray }}>{a.months} month{a.months === 1 ? '' : 's'} from {monthWord(a.first_month)}</span>
          <button type="button" style={{ ...btnP, minHeight: 36 }} onClick={() => act(a.status === 'approved' ? 'pay' : 'decide', a)}>{a.status === 'approved' ? 'Pay out' : 'Review'}</button></Row>
      )}
      {a.status === 'paid' && !started && (
        <Row><span style={{ color: ds.gray }}>Marked paid by mistake?</span><button type="button" disabled={busy} style={disabled(small, busy)} onClick={() => { if (window.confirm('Undo the payment? It goes back to “To pay”.')) run(advanceStep(a.id, 'unpay')) }}>Undo payment</button></Row>
      )}
      {['paid', 'finished'].includes(a.status) && started && (
        <Row><span style={{ color: ds.gray }}>Recorded something wrong?</span><button type="button" disabled={busy} style={disabled(small, busy)} onClick={() => { if (window.confirm('Undo the last thing recorded on this advance?')) run(advanceStep(a.id, 'undo')) }}>Undo last</button></Row>
      )}
    </div>
  )
}

export default function AdvancesTab({ team }) {
  const isMobile = useIsMobile()
  const [view, setView] = useState('owing')
  const [dept, setDept] = useState('')
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState(null)
  const [openId, setOpenId] = useState(null)
  const [panel, setPanel] = useState(null)      // {kind, a}
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { const t = setTimeout(() => { setQ(typed); setOffset(0) }, 300); return () => clearTimeout(t) }, [typed])
  useEffect(() => {
    let live = true
    getAdvances({ view, q, department_id: dept, limit: PAGE, offset }).then((r) => { if (live) setData({ ...r, view }) })
      .catch((e) => { if (live) setErr(hrError(e, 'Could not load the advances.')) })
    return () => { live = false }
  }, [view, q, dept, offset, tick])
  const close = useCallback(() => setPanel(null), [])
  const saved = useCallback(() => { setPanel(null); setErr(''); setTick((t) => t + 1) }, [])
  const act = (kind, a) => setPanel({ kind, a })
  const run = (p) => { setBusy(true); setErr(''); p.then(saved).catch((e) => { setErr(hrError(e)); setTick((t) => t + 1) }).finally(() => setBusy(false)) }
  const excel = () => exportAdvances().then((blob) => {
    const url = URL.createObjectURL(blob)
    Object.assign(document.createElement('a'), { href: url, download: 'salary-advances.xlsx' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }).catch(() => setErr('Could not make the Excel file.'))

  const s = data?.stats
  const month = data?.month
  const items = data?.view === view ? data.items : []
  const thisMonth = (a) => {
    if (a.status !== 'paid') return '—'
    if (a.next && a.next.month <= month) return nairaShort(a.next.amount)
    return a.plan.some((e) => e.month === month && e.state === 'skipped') ? 'Skipped' : '—'
  }

  return (
    <>
      {s && (
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: isMobile ? 'repeat(2, minmax(0,1fr))' : 'repeat(4, minmax(0,1fr))' }}>
          <Stat small={isMobile} label="Staff owe you" value={nairaShort(s.owed)} color={s.owed > 0 ? OWED : undefined} sub={`${s.people} ${s.people === 1 ? 'person' : 'people'}`} />
          <Stat small={isMobile} label="Due this month" value={nairaShort(s.due)} sub={`from ${monthWord(month)} salaries`} />
          <Stat small={isMobile} label="Waiting for approval" value={s.waiting} sub={`${nairaShort(s.waiting_amount)} asked`} />
          <Stat small={isMobile} label="Approved, not paid" value={s.to_pay} sub={`${nairaShort(s.to_pay_amount)} to hand over`} />
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: isMobile ? '1 1 100%' : '1 1 220px' }}>
          <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 11, top: 13 }} />
          <input style={{ ...inp, paddingLeft: 34 }} aria-label="Search a person" placeholder="Search a person" maxLength={60} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
        <select aria-label="Department" style={{ ...inp, width: 'auto', maxWidth: 220, flex: isMobile ? '1 1 100%' : 'none' }} value={dept} onChange={(e) => { setDept(e.target.value); setOffset(0) }}>
          <option value="">All departments</option>
          {team.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <button type="button" style={{ ...btnG, flex: isMobile ? 1 : 'none' }} onClick={excel}><Download size={15} />Excel</button>
        <button type="button" style={{ ...btnP, flex: isMobile ? 1 : 'none' }} disabled={!data} onClick={() => act('new')}><Plus size={15} />New advance</button>
      </div>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', padding: '8px 14px', borderBottom: `1px solid ${ds.border}` }}>
          <Chips label="Show" options={[['owing', 'Owing'], ['waiting', 'Waiting'], ['to_pay', 'To pay'], ['finished', 'Finished'], ['declined', 'Declined']]} counts={data?.counts || {}} value={view} onPick={(v) => { setView(v); setOffset(0); setOpenId(null) }} />
        </div>
        {!isMobile && items.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 8, padding: '8px 16px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' }}>
            <div>Person</div><div style={{ textAlign: 'right' }}>Advance</div><div style={{ textAlign: 'right' }}>Paid back</div><div style={{ textAlign: 'right' }}>Left</div><div style={{ textAlign: 'right' }}>This month</div><div />
          </div>
        )}
        {data?.view !== view && !err && <Empty><Loading list /></Empty>}
        {items.map((a) => {
          const on = openId === a.id
          const [tag, tone] = advanceTag(a, month)
          const who = (
            <span style={{ display: 'flex', gap: 9, alignItems: 'center', minWidth: 0 }}>{on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<Face name={a.name} size={30} />
              <span style={{ minWidth: 0, textAlign: 'left' }}><b style={{ display: 'block', fontSize: 13.5 }}>{a.name}</b><span style={{ display: 'block', fontSize: 12, color: ds.gray }}>{[a.job_title, a.paid_on ? `paid ${day(a.paid_on)}` : `asked ${day(a.asked_on)}`].filter(Boolean).join(' · ')}</span></span></span>
          )
          const owing = ['paid', 'finished'].includes(a.status)
          return (
            <div key={a.id}>
              <button type="button" aria-expanded={on} onClick={() => (a.status === 'waiting' ? act('decide', a) : setOpenId(on ? null : a.id))}
                style={{ width: '100%', display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr) auto' : COLS, gap: 8, alignItems: 'center', padding: '8px 16px', border: 0, borderBottom: '1px solid #EEF0F4', background: on ? ds.mint : '#fff', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, fontSize: 13.5, textAlign: 'right' }}>
                {who}
                {isMobile ? (
                  <span><b style={{ display: 'block', ...(a.left > 0 ? red : {}) }}>{nairaShort(owing ? a.left : a.amount)}</b><Tag tone={tone}>{tag}</Tag></span>
                ) : <>
                  <span>{nairaShort(a.amount)}</span><span>{owing ? nairaShort(a.paid_back) : '—'}</span><b style={a.left > 0 ? red : undefined}>{owing ? nairaShort(a.left) : '—'}</b><span>{thisMonth(a)}</span><span><Tag tone={tone}>{tag}</Tag></span>
                </>}
              </button>
              {on && <Detail a={a} act={act} run={run} busy={busy} />}
            </div>
          )
        })}
        {data?.view === view && !items.length && <Empty>{q || dept ? 'Nothing matches.' : view === 'owing' ? 'Nobody owes an advance.' : 'Nothing here.'}</Empty>}
        <Pager offset={offset} size={PAGE} total={data?.view === view ? data.total : 0} onPage={setOffset} />
      </div>
      {panel?.kind === 'new' && <New month={month} onClose={close} onSaved={() => { setView('waiting'); saved() }} />}
      {panel?.kind === 'decide' && <Decide a={panel.a} month={month} onClose={close} onSaved={saved} />}
      {panel?.kind === 'pay' && <Pay a={panel.a} data={data} onClose={close} onSaved={saved} />}
      {panel?.kind === 'cash' && <CashBack a={panel.a} data={data} onClose={close} onSaved={saved} />}
      {panel?.kind === 'skip' && <Skip a={panel.a} onClose={close} onSaved={saved} />}
    </>
  )
}
