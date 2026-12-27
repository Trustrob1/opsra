/**
 * frontend/src/modules/sales/DayClose.jsx
 * DAY-CLOSE-1 — Sales > End of day: what should be there per way of paying (receipts minus refunds, and for cash minus
 * expenses paid from the till, ACCOUNTS-1), what was counted,
 * the difference and why, then Close the day. Owners and operations managers; only an owner reopens a closed day.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getDayClose, getDayHistory, closeDay, reopenDay, apiError } from '../../services/invoices.service'
import { naira, niceDate, todayYmd, METHOD_LABEL, card, lab, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { useRegions } from '../invoices/useRegions'
import { money } from '../accounts/accountsMoney'
import { useIsMobile } from '../../hooks/useIsMobile'
import { MyDayPanel } from '../hospitality/MyDay'   // MY-DAY-1

const hotel = () => { try { return localStorage.getItem('opsra_vertical') === 'hospitality' } catch { return false } }

const row = { display: 'flex', gap: 10, alignItems: 'center', padding: '12px 14px', borderBottom: `1px solid ${ds.border}`, minWidth: 740, fontSize: 14 }
const head = { ...row, background: ds.light, color: ds.gray, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px' }
const diffText = (d) => (Math.abs(d) < 0.005 ? <b style={{ color: ds.green }}>Matches</b> : <b style={{ color: d < 0 ? ds.red : '#C05A00' }}>{d < 0 ? '−' : '+'}{naira(Math.abs(d))}</b>)
const n = (v) => (v === '' || v === '-' || v == null ? null : Number(v))
const signed = money   // cash can go below zero when more left the till than came in
const typed = (v, below) => `${below && v.trim().startsWith('-') ? '-' : ''}${v.replace(/[^\d.]/g, '')}`
const col = { flex: '1 1 0', minWidth: 84, textAlign: 'right', whiteSpace: 'nowrap' }

export default function DayClose() {
  const regions = useRegions()
  const isMobile = useIsMobile()
  const [day, setDay] = useState(todayYmd())
  const [region, setRegion] = useState('')     // a sales region, or 'branch:<id>' (BRANCHES-4c)
  const [ticked, setTicked] = useState({})     // till payments from this branch's till
  const [data, setData] = useState(null)
  const [counts, setCounts] = useState({})
  const [reasons, setReasons] = useState({})
  const [history, setHistory] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [person, setPerson] = useState('')       // MY-DAY-1: whose day is open

  const load = useCallback(() => {
    getDayClose(day, region).then((r) => { setData(r); setErr(''); setCounts({}); setReasons({}); setTicked({}) }).catch((e) => { setData(null); setErr(apiError(e)) })
    getDayHistory().then((r) => setHistory(r?.items || [])).catch(() => setHistory([]))
  }, [day, region])
  useEffect(() => { load() }, [load])

  if (!data) return <div style={{ display: 'grid', gap: 12 }}>{err ? <div role="alert" style={{ ...card, color: '#9B2C2C' }}>{err}</div> : <div style={{ color: ds.gray }}><Loading icon="sales" text="Getting today’s sales…" /></div>}</div>

  const closed = data.closing
  const branches = data.branches || []
  const chosen = data.region                 // the server moves a limited manager to their own branch
  const isBranch = String(chosen || '').startsWith('branch:')
  const isHotel = hotel()
  const choices = !closed && data.till_choices ? data.till_choices : null
  const sumOf = (rows) => (rows || []).filter((x) => ticked[x.id]).reduce((t, x) => t + x.amount, 0)
  const spent = choices ? sumOf(choices.paid_out) : 0
  const taken = choices ? sumOf(choices.moved) : 0
  const lines = closed ? closed.lines : data.lines.map((l) => (choices && l.method === 'cash'
    ? { ...l, paid_out: spent, moved: taken, expected: Math.round((l.expected - spent - taken) * 100) / 100 } : l))
  const view = lines.map((l) => {
    const counted = closed ? l.counted : n(counts[l.method])
    return { ...l, counted, diff: counted == null ? null : counted - l.expected }
  })
  const missing = view.some((l) => l.counted == null)
  const needReason = view.some((l) => l.diff != null && Math.abs(l.diff) >= 0.005 && !(reasons[l.method] || '').trim())
  const s = closed ? closed.summary : data.summary
  const byRep = closed ? (closed.summary.by_rep || []) : data.by_rep
  const waiting = closed ? (closed.summary.waiting || data.waiting) : data.waiting
  const paidOut = choices ? [] : (closed ? closed.summary.paid_out : data.paid_out) || []   // ACCOUNTS-1
  const moved = choices ? [] : (closed ? closed.summary.moved : data.moved) || []            // ACCOUNTS-2: to the bank or petty cash, not spent
  const hasMoved = view.some((l) => l.moved !== 0 && l.moved != null)
  const movedText = (v) => (v < 0 ? `${money(-v)} back in` : money(v))   // HR-4: an advance paid back into the till
  const moneyList = (title, rows) => (
    <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '10px 16px', flex: '1 1 300px', maxWidth: 620, minWidth: 0 }}>
      <div style={{ ...lab }}>{title}</div>
      {rows.map((p) => (
        <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 14, padding: '7px 0', borderTop: '1px solid #EEF0F4', fontSize: 14 }}>
          <span style={{ color: ds.gray, minWidth: 0 }}>{p.what}{p.who ? ` · ${p.who}` : ''}{p.waiting ? ' · waiting for approval' : ''}</span><b style={{ whiteSpace: 'nowrap' }}>{p.amount < 0 ? movedText(p.amount) : money(p.amount)}</b>
        </div>
      ))}
    </div>
  )

  const run = (fn) => { setBusy(true); setErr(''); fn().then(() => load()).catch((e) => setErr(apiError(e))).finally(() => setBusy(false)) }
  const tillRows = choices ? [...choices.paid_out, ...choices.moved] : []
  const close = () => run(() => closeDay({ day, region: chosen, till_ids: tillRows.filter((x) => ticked[x.id]).map((x) => x.id), counts: Object.fromEntries(view.map((l) => [l.method, { counted: l.counted, reason: reasons[l.method] || undefined }])) }))
  const label = (m) => METHOD_LABEL[m] || m

  const countedBox = (l, width) => (
    <input aria-label={`${label(l.method)} counted`} inputMode="decimal" style={{ ...inp, width, textAlign: 'right' }}
      value={counts[l.method] ?? ''} onChange={(e) => setCounts({ ...counts, [l.method]: typed(e.target.value, l.expected < 0) })} />
  )
  const reasonRow = (l) => l.diff != null && Math.abs(l.diff) >= 0.005 && (closed ? <div style={{ color: ds.gray, fontSize: 13.5 }}>Reason: {l.reason}</div> : (
    <input aria-label={`Why is ${label(l.method)} ${l.diff < 0 ? 'short' : 'over'}?`} style={inp} maxLength={300}
      placeholder={`Why is ${label(l.method).toLowerCase()} ${l.diff < 0 ? 'short' : 'over'} by ${naira(Math.abs(l.diff))}?`}
      value={reasons[l.method] || ''} onChange={(e) => setReasons({ ...reasons, [l.method]: e.target.value })} />
  ))
  const pair = (k, v) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14 }}><span style={{ color: ds.gray }}>{k}</span><span>{v}</span></div>

  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0,1fr)' }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
        <label><span style={lab}>Day</span><input type="date" style={{ ...inp, width: 'auto' }} max={todayYmd()} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
        {branches.length > 0 && <label><span style={lab}>Branch</span>
          <select style={{ ...inp, width: 'auto', minWidth: 180 }} value={isBranch ? chosen : ''} onChange={(e) => setRegion(e.target.value)}>
            {data.whole_business && <option value="">Whole business</option>}{branches.map((b) => <option key={b.id} value={`branch:${b.id}`}>{b.name}</option>)}</select></label>}
        {!isBranch && (branches.length === 0 || regions.length > 0) && <label><span style={lab}>Region</span>
          <select style={{ ...inp, width: 'auto', minWidth: 180 }} value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="">All regions</option>{regions.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>}
      </div>
      {err && <div role="alert" style={{ background: '#FFF5F5', border: '1px solid #F5C2C2', color: '#9B2C2C', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{err}</div>}
      {closed && (
        <div role="status" style={{ background: ds.mint, border: `1px solid ${ds.teal}`, borderRadius: 10, padding: '10px 14px', fontSize: 14, color: ds.dark }}>
          Closed {niceDate(closed.closed_at)}{closed.closed_by_name ? ` by ${closed.closed_by_name}` : ''}.
          {closed.changed_since && <b style={{ color: '#C05A00' }}> Money was recorded for this day after it was closed.</b>}
          {data.can_reopen && <button type="button" style={{ ...btnG, minHeight: 34, marginLeft: 12 }} disabled={busy} onClick={() => run(() => reopenDay({ day, region: chosen }))}>Reopen day</button>}
        </div>
      )}

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ ...card, flex: '999 1 800px', minWidth: 0, display: 'grid', gap: 12 }}>
          <div style={{ ...lab, marginBottom: 0 }}>{niceDate(day)} by how customers paid</div>
          {!closed && data.caution && (data.caution.received || data.caution.used || data.caution.returned) ? (
            <div style={{ fontSize: 13.5, color: ds.gray, background: '#F6F8FC', borderRadius: 10, padding: '8px 12px' }}>
              Caution deposits (guests’ money, not sales): taken {money(data.caution.received)}, returned {money(data.caution.returned)}, used for damage or bills {money(data.caution.used)}. “Expected” already allows for this.
            </div>) : null}
          {data.brought_forward && (
            <div style={{ background: '#EEF0F4', borderRadius: 12, padding: '12px 14px', fontSize: 14, lineHeight: 1.5, color: ds.dark }}>
              <b>Brought forward from before Opsra</b><br />Paid for rooms {naira(data.brought_forward.paid)} · Deposits {naira(data.brought_forward.deposit)}<br />
              Shown for your records. Not added to money received or earnings.
            </div>)}
          {view.length === 0 ? <div style={{ color: ds.gray }}>No money was recorded on this day.</div> : isMobile ? view.map((l) => (
            <div key={l.method} style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '10px 14px', display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{label(l.method)}</b><span style={{ color: ds.gray, fontSize: 13 }}>{l.sales} sale{l.sales === 1 ? '' : 's'}</span></div>
              {pair('Received', money(l.received))}
              {l.refunded > 0 && pair('Refunded', money(l.refunded))}
              {l.paid_out > 0 && pair('Paid out', <b style={{ background: '#FFF8EC', borderRadius: 6, padding: '2px 6px' }}>{money(l.paid_out)}</b>)}
              {!!l.moved && pair('Moved', <b style={{ background: '#FFF8EC', borderRadius: 6, padding: '2px 6px' }}>{movedText(l.moved)}</b>)}
              {!!l.caution && pair('Caution deposits', <b>{signed(l.caution)}</b>)}
              {pair('Expected', <b>{signed(l.expected)}</b>)}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 14 }}><span style={{ color: ds.gray }}>Counted</span>{closed ? <span>{signed(l.counted)}</span> : countedBox(l, 150)}</div>
              {pair('Difference', l.diff == null ? <span style={{ color: ds.gray }}>—</span> : diffText(l.diff))}
              {reasonRow(l)}
            </div>
          )) : (
            <div style={{ overflowX: 'auto', border: `1.5px solid ${ds.border}`, borderRadius: 12 }}>
              <div style={head}><div style={{ width: 110 }}>How paid</div><div style={col}>Received</div><div style={col}>Refunded</div><div style={col}>Paid out</div>{hasMoved && <div style={col}>Moved</div>}
                <div style={col}>Expected</div><div style={{ width: 120, textAlign: 'right' }}>Counted</div><div style={{ width: 100, textAlign: 'right' }}>Difference</div></div>
              {view.map((l) => (
                <div key={l.method}>
                  <div style={row}>
                    <div style={{ width: 110 }}><b>{label(l.method)}</b><div style={{ color: ds.gray, fontSize: 12 }}>{l.sales} sale{l.sales === 1 ? '' : 's'}</div></div>
                    <div style={col}>{money(l.received)}</div>
                    <div style={col}>{money(l.refunded)}</div>
                    <div style={col}>{l.paid_out > 0 ? <b style={{ background: '#FFF8EC', borderRadius: 6, padding: '3px 6px' }}>{money(l.paid_out)}</b> : money(0)}</div>
                    {hasMoved && <div style={col}>{l.moved ? <b style={{ background: '#FFF8EC', borderRadius: 6, padding: '3px 6px' }}>{movedText(l.moved)}</b> : money(0)}</div>}
                    <div style={col}><b>{signed(l.expected)}</b></div>
                    <div style={{ width: 120, textAlign: 'right' }}>
                      {closed ? signed(l.counted) : countedBox(l, 116)}
                    </div>
                    <div style={{ width: 100, textAlign: 'right' }}>{l.diff == null ? <span style={{ color: ds.gray }}>—</span> : diffText(l.diff)}</div>
                  </div>
                  {l.diff != null && Math.abs(l.diff) >= 0.005 && <div style={{ padding: '0 16px 12px', minWidth: 740 }}>{reasonRow(l)}</div>}
                </div>
              ))}
            </div>
          )}
          {tillRows.length > 0 && (
            <fieldset style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '10px 16px', margin: 0, minWidth: 0 }}>
              <legend style={lab}>Cash paid from a till today</legend>
              <div style={{ color: ds.gray, fontSize: 13.5, marginBottom: 4 }}>Tick what came out of this branch’s till.</div>
              {tillRows.map((p) => (
                <label key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, borderTop: '1px solid #EEF0F4', fontSize: 14, cursor: 'pointer' }}>
                  <input type="checkbox" style={{ width: 20, height: 20 }} checked={!!ticked[p.id]} onChange={(e) => setTicked({ ...ticked, [p.id]: e.target.checked })} />
                  <span style={{ flex: 1, minWidth: 0, color: ds.gray }}>{p.what}{p.who ? ` · ${p.who}` : ''}{p.waiting ? ' · waiting for approval' : ''}</span>
                  <b style={{ whiteSpace: 'nowrap' }}>{p.amount < 0 ? movedText(p.amount) : money(p.amount)}</b>
                </label>))}
            </fieldset>)}
          {isBranch && !closed && data.untied > 0 && <div style={{ color: ds.gray, fontSize: 13.5 }}>{naira(data.untied)} taken today isn’t tied to a branch. It is counted in the whole-business close.</div>}
          {(paidOut.length > 0 || moved.length > 0) && (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              {paidOut.length > 0 && moneyList('Paid out of the till (spent)', paidOut)}
              {moved.length > 0 && moneyList('Moved out of the till (not spent)', moved)}
            </div>
          )}
        </div>

        <div style={{ ...card, flex: '1 1 340px', maxWidth: 620, display: 'grid', gap: 10 }}>
          <div style={{ ...lab, marginBottom: 0 }}>Day summary</div>
          {[['Sales made', s.sales], ['Total sold', naira(s.total_sold)], ['Refunds', naira(s.refunds)],
            ...(s.store_credit ? [['Refunded as store credit', naira(s.store_credit)]] : []),
            ['Invoices raised, not yet paid', naira(s.unpaid)]].map(([k, v]) => (
            <div key={k} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15 }}><span style={{ color: ds.gray }}>{k}</span><b>{v}</b></div>))}
          {byRep.length > 0 && <><div style={{ borderTop: `1px solid ${ds.border}` }} /><div style={{ ...lab, marginBottom: 0 }}>By rep</div>
            {byRep.map((r) => {
              const line = <><span>{r.name}{isHotel && r.user_id ? ' ›' : ''}</span><span>{r.sales} sale{r.sales === 1 ? '' : 's'} · {naira(r.amount)}</span></>
              const look = { display: 'flex', justifyContent: 'space-between', fontSize: 14.5, gap: 8 }
              return isHotel && r.user_id                                   // MY-DAY-1: open that person's day
                ? <button key={r.name} type="button" onClick={() => setPerson(r.user_id)} style={{ ...look, width: '100%', minHeight: 40, alignItems: 'center', background: 'none', border: 0, padding: 0, color: ds.teal, fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left' }}>{line}</button>
                : <div key={r.name} style={look}>{line}</div>
            })}</>}
          {person && <MyDayPanel userId={person} date={day} propertyId={chosen?.startsWith('branch:') ? chosen.slice(7) : undefined} onClose={() => setPerson('')} />}
          {waiting?.count > 0 && <div style={{ background: '#FFF3E0', color: '#9A4A00', borderRadius: 10, padding: '10px 14px', fontSize: 13.5, fontWeight: 600 }}>
            {waiting.count} payment{waiting.count === 1 ? '' : 's'} of {naira(waiting.amount)} {waiting.count === 1 ? 'is' : 'are'} still waiting for confirmation. {waiting.count === 1 ? 'It' : 'They'} count on the day confirmed.</div>}
          {!closed && <button type="button" style={disabled({ ...btnP, minHeight: 52, fontSize: 16 }, busy || missing || needReason || view.length === 0)}
            disabled={busy || missing || needReason || view.length === 0} onClick={close}>{busy ? 'Closing…' : 'Close the day'}</button>}
          {!closed && (missing || needReason) && view.length > 0 && <div style={{ color: ds.gray, fontSize: 13, textAlign: 'center' }}>{missing ? 'Enter what was counted for every row.' : 'Say why for each difference.'}</div>}
          <div style={{ color: ds.gray, fontSize: 13, textAlign: 'center' }}>Once closed, only the owner can reopen the day.</div>
        </div>
      </div>

      {history.length > 0 && (
        <div style={{ ...card, display: 'grid', gap: 8 }}>
          <div style={{ ...lab, marginBottom: 0 }}>Recently closed</div>
          {history.map((h) => (
            <button key={`${h.day}|${h.region}`} type="button" onClick={() => { setDay(h.day); setRegion(h.region) }}
              style={{ display: 'flex', gap: 10, background: 'none', border: 'none', padding: '6px 0', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, textAlign: 'left', flexWrap: 'wrap' }}>
              <b style={{ color: ds.dark }}>{niceDate(h.day)}</b><span style={{ color: ds.gray }}>{h.branch_name || (h.region ? h.region : 'Whole business')}{h.closed_by_name ? ` · ${h.closed_by_name}` : ''}</span>
              <span style={{ marginLeft: 'auto' }}>{diffText(h.difference)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
