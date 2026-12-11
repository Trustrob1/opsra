/** HR-4 — on My work: my salary advance, asking for one, and what is left to pay back. */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled, nairaShort } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox, OWED } from '../accounts/accountsUi'
import { getMyAdvances, askAdvance, advanceStep, hrError } from '../../services/hr.service'
import { monthWord, monthsFrom, listWords, instalment, amountOf, day } from './hrLogic'
import { Tag, Section, Row, Empty } from './hrUi'

const info = { background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '10px 12px', fontSize: 13.5 }
const STATE = { salary: ['Paid', 'ok'], cash: ['Paid in cash', 'ok'], skipped: ['Skipped', 'warn'] }

function Ask({ owed, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const [f, setF] = useState({ amount: '', months: 1, reason: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const amount = amountOf(f.amount)
  const months = monthsFrom(new Date().toISOString().slice(0, 7), f.months).map(monthWord)
  const off = busy || !amount || !f.reason.trim()
  const send = () => {
    setBusy(true); setErr('')
    askAdvance({ amount, months: f.months, reason: f.reason.trim() }).then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title="Salary advance"
      footer={<button type="button" disabled={off} style={disabled({ ...btnP, flex: 1, minHeight: 48 }, off)} onClick={send}>{busy ? 'Sending…' : 'Send request'}</button>}>
      <ErrorBox>{err}</ErrorBox>
      <Field label="How much?"><input style={{ ...inp, fontSize: 22, fontWeight: 800, minHeight: 54 }} inputMode="decimal" placeholder="₦" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
      <div>
        <span style={{ display: 'block', fontSize: 11, fontWeight: 600, color: ds.gray, textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 5 }}>Pay back over</span>
        <div role="group" aria-label="Pay back over" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 6 }}>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <button key={n} type="button" aria-pressed={f.months === n} onClick={() => setF({ ...f, months: n })}
              style={{ minHeight: 42, borderRadius: 10, border: `1.5px solid ${f.months === n ? ds.teal : ds.border}`, background: f.months === n ? ds.mint : '#fff', fontFamily: ds.fontDm, fontWeight: 700, fontSize: 13.5, color: ds.dark, cursor: 'pointer' }}>{n} month{n === 1 ? '' : 's'}</button>
          ))}
        </div>
      </div>
      <Field label="What is it for?"><input style={inp} maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      {amount > 0 && (
        <div style={info}><b style={{ display: 'block' }}>{f.months === 1 ? nairaShort(amount) : `${nairaShort(instalment(amount, f.months))} a month for ${f.months} months`}</b>
          Taken from your {listWords(months)} salary, if approved.</div>
      )}
      <div style={{ fontSize: 12.5, color: ds.gray }}>The owner or a manager decides.{owed > 0 && <> You still owe <b style={{ color: OWED }}>{nairaShort(owed)}</b> on an earlier advance.</>}</div>
    </Panel>
  )
}

function Mine({ data, onClose, onAsk, onCancel }) {
  const isMobile = useIsMobile()
  const running = data.items.filter((a) => ['waiting', 'approved', 'paid'].includes(a.status))
  const earlier = data.items.filter((a) => ['finished', 'declined'].includes(a.status))
  return (
    <Panel isMobile={isMobile} onClose={onClose} title="My advances"
      footer={data.can_ask && !data.items.some((a) => a.status === 'waiting') ? <button type="button" style={{ ...btnP, flex: 1, minHeight: 48 }} onClick={onAsk}>Ask for an advance</button> : null}>
      <div style={{ background: '#F6F7FA', borderRadius: 12, padding: '12px 14px' }}>
        <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 700 }}>You still owe</div>
        <div style={{ fontSize: 26, fontWeight: 800, color: data.owed > 0 ? OWED : ds.dark }}>{nairaShort(data.owed)}</div>
      </div>
      {running.map((a) => (
        <Section key={a.id} title={`${nairaShort(a.amount)} advance`} action={a.status === 'paid' ? <span style={{ fontSize: 12.5, color: ds.gray }}>paid {day(a.paid_on)}</span>
          : <Tag tone="warn">{a.status === 'waiting' ? 'Waiting' : 'Approved, not paid'}</Tag>}>
          {a.status === 'paid' ? a.plan.map((e, i) => {
            const [text, tone] = STATE[e.state] || (a.plan.findIndex((x) => x.state === 'due') === i ? ['Next', 'warn'] : ['To come', 'off'])
            return (
              <Row key={i}><span><b>{monthWord(e.month)} salary</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{nairaShort(e.amount)}{e.note ? ` · ${e.note}` : ''}</span></span><Tag tone={tone}>{text}</Tag></Row>
            )
          }) : (
            <Row wrap><span style={{ color: ds.gray, flex: 1 }}>{a.months} month{a.months === 1 ? '' : 's'} · {a.reason}</span>
              {a.status === 'waiting' && <button type="button" style={{ ...btnG, minHeight: 32, fontSize: 13, color: '#B42318' }} onClick={() => onCancel(a.id)}>Cancel</button>}</Row>
          )}
        </Section>
      ))}
      {earlier.length > 0 && (
        <Section title="Earlier">
          {earlier.map((a) => (
            <Row key={a.id}><span><b>{nairaShort(a.amount)}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{day(a.asked_on)}{a.decide_note ? ` · “${a.decide_note}”` : ''}</span></span>
              <Tag tone={a.status === 'declined' ? 'bad' : 'off'}>{a.status === 'declined' ? 'Declined' : 'Finished'}</Tag></Row>
          ))}
        </Section>
      )}
      {!data.items.length && <Empty>You have not asked for an advance.</Empty>}
    </Panel>
  )
}

export default function MyAdvances() {
  const [data, setData] = useState(null)
  const [open, setOpen] = useState('')      // '' | ask | mine
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    getMyAdvances().then((r) => { if (live) setData(r) }).catch(() => { /* the rest of My work still shows */ })
    return () => { live = false }
  }, [tick])
  const close = useCallback(() => setOpen(''), [])
  const saved = useCallback(() => { setOpen(''); setTick((t) => t + 1) }, [])
  if (!data?.staff || !(data.can_ask || data.items.length)) return null
  const paid = data.items.filter((a) => a.status === 'paid')
  const waiting = data.items.find((a) => a.status === 'waiting' || a.status === 'approved')
  const next = paid.map((a) => a.next).filter(Boolean).sort((a, b) => a.month.localeCompare(b.month))[0]
  const nextSum = paid.reduce((n, a) => n + (a.next && a.next.month === next?.month ? a.next.amount : 0), 0)
  const cancel = (id) => { if (window.confirm('Cancel this request?')) advanceStep(id, 'cancel').then(saved).catch((e) => setErr(hrError(e))) }
  return (
    <Section title="Salary advance" action={data.can_ask && !waiting && <button type="button" style={{ ...btnG, minHeight: 32, fontSize: 13 }} onClick={() => setOpen('ask')}>Ask for one</button>}>
      <ErrorBox>{err}</ErrorBox>
      {data.owed > 0 && (
        <Row><span><b>Still to pay back</b>{next && <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Next: {nairaShort(nextSum)} from {monthWord(next.month)} salary</span>}</span>
          <b style={{ color: OWED, fontSize: 17 }}>{nairaShort(data.owed)}</b></Row>
      )}
      {waiting && <Row><span>{nairaShort(waiting.amount)} asked</span><Tag tone="warn">{waiting.status === 'waiting' ? 'Waiting' : 'Approved, not paid'}</Tag></Row>}
      {data.items.length > 0 ? (
        <Row><button type="button" style={{ border: 0, background: 'transparent', padding: 0, minHeight: 30, color: ds.tealDark, fontWeight: 700, fontFamily: ds.fontDm, fontSize: 13.5, cursor: 'pointer' }} onClick={() => setOpen('mine')}>See my advances</button>
          <span style={{ color: ds.gray, fontSize: 12.5 }}>{paid.length ? `${paid.length} running` : ''}</span></Row>
      ) : <Empty>Need part of your salary early? Ask here.</Empty>}
      {open === 'ask' && <Ask owed={data.owed} onClose={close} onSaved={saved} />}
      {open === 'mine' && <Mine data={data} onClose={close} onAsk={() => setOpen('ask')} onCancel={cancel} />}
    </Section>
  )
}
