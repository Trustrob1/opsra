/**
 * REFUND-1: what the hotel owes guests, for the owner and managers.
 * To refund (guests who have left or cancelled), Still staying (not due yet) and Refunded, and the screen
 * that sends one refund: the guest's account, their ledger, and Done once the money has gone.
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Check, Copy } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import Loading from '../../components/Loading'
import {
  askRefund, getPaymentAccounts, getProperties, getRefundRequest, getRefunds, hospError, refundDone,
} from '../../services/hospitality.service'
import { useBranch, useBranchStore } from './branchStore'
import { clearNav, peekNav, goHosp } from './hospNav'
import { Ledger, Owed, RefundForm, choice } from './RefundParts'
import { EMPTY_REFUND, refundBody, refundWhy } from './refundLogic'
import { money } from './refundMoney'
import { when } from './storeLogic'
import useRefundsWaiting from './useRefundsWaiting'
import CautionReturns from './CautionReturns'   // CAUTION-1

const gray = { color: ds.gray, fontSize: 13.5 }
const changed = () => window.dispatchEvent(new Event('opsra:refunds-changed'))

function CopyRow({ label, value }) {
  const [done, setDone] = useState(false)
  const copy = () => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }).catch(() => {})
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderTop: '1px solid #EEF0F4' }}>
      <span style={{ width: 104, flex: 'none', ...gray }}>{label}</span>
      <strong style={{ flex: 1, minWidth: 0, fontSize: 17, color: ds.dark, overflowWrap: 'anywhere' }}>{value}</strong>
      <button type="button" aria-label={`Copy ${label.toLowerCase()}`} style={{ ...btnG, minHeight: 40 }} onClick={copy}>{done ? <><Check size={15} aria-hidden="true" /> Copied</> : <><Copy size={15} aria-hidden="true" /> Copy</>}</button>
    </div>
  )
}

function SendRefund({ rid, onBack, phone }) {
  const [d, setD] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [account, setAccount] = useState('')
  const [method, setMethod] = useState('bank_transfer')
  const [form, setForm] = useState(EMPTY_REFUND)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(0)

  const load = useCallback(() => {
    getRefundRequest(rid).then((x) => {
      setD(x)
      if (x.request?.method === 'cash') setMethod('cash')
      getPaymentAccounts(x.property_id, true).then((a) => setAccounts((a?.items || a || []).filter((y) => y.kind === 'bank'))).catch(() => {})
    }).catch((e) => setErr(hospError(e)))
  }, [rid])
  useEffect(() => { load() }, [load])

  const act = async (fn) => { setBusy(true); setErr(''); try { await fn() } catch (e) { setErr(hospError(e)); load() } finally { setBusy(false) } }
  const q = d?.request
  const needAccount = method === 'bank_transfer' && accounts.length > 0
  const off = busy || !d || d.amount_kobo <= 0 || (needAccount && !account)
  const finish = () => act(async () => {
    await refundDone(rid, { amount_kobo: d.amount_kobo, method, payment_account_id: needAccount ? account : null })
    setSent(d.amount_kobo); changed()
  })
  const saveDetails = () => act(async () => { await askRefund(rid, refundBody(form)); setEditing(false); load() })

  const back = <button type="button" style={{ ...btnG, justifySelf: 'start' }} onClick={onBack}><ArrowLeft size={15} aria-hidden="true" /> All refunds</button>
  if (!d) return <div style={{ display: 'grid', gap: 12 }}>{back}{err ? <div style={errBox} role="alert">{err}</div> : <Loading />}</div>
  if (sent) {
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        <div role="status" style={{ background: '#E7F6EE', border: '1px solid #A9DCC0', borderRadius: 14, padding: 16, color: '#14532D' }}>
          <strong>Done.</strong> {money(sent)} to {d.guest_name} is recorded on their bill and the notice is cleared.</div>
        {back}
      </div>
    )
  }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {back}
      <h3 style={{ margin: 0, color: ds.dark, fontSize: 19 }}>Refund to {d.guest_name} <span style={gray}>{d.room}</span></h3>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : '1fr 1fr', gap: 18, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 12 }}>
          <Owed label={d.amount_kobo > 0 ? 'Amount to send' : 'Nothing left to send'} kobo={d.amount_kobo} />
          {q && !editing && (q.method === 'transfer' ? (
            <div style={{ border: '1px solid #E1E5EC', borderRadius: 12, overflow: 'hidden', background: '#fff' }}>
              <CopyRow label="Bank" value={q.bank_name} />
              <CopyRow label="Account number" value={q.account_number} />
              <CopyRow label="Account name" value={q.account_name} />
              {d.guest_phone && <CopyRow label="Guest phone" value={d.guest_phone} />}
            </div>
          ) : <div style={{ ...card, ...gray }}>The guest wants cash.{d.guest_phone ? ` Phone ${d.guest_phone}.` : ''}</div>)}
          {q && !editing && <div style={gray}>Asked{q.requested_by_name ? ` by ${q.requested_by_name}` : ''} · {when(q.requested_at)}</div>}
          {!q && !editing && d.amount_kobo > 0 && <div style={{ ...card, ...gray }}>No account details yet.{d.guest_phone ? ` Guest phone: ${d.guest_phone}.` : ''}</div>}
          {!editing && d.amount_kobo > 0 && <button type="button" style={{ ...btnG, justifySelf: 'start' }} onClick={() => setEditing(true)}>{q ? 'Change account details' : 'Add account details'}</button>}
          {editing && (
            <div style={{ ...card, display: 'grid', gap: 10 }}>
              <RefundForm value={form} onChange={setForm} />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={disabled(btnP, busy || !!refundWhy(form))} disabled={busy || !!refundWhy(form)} onClick={saveDetails}>Save details</button>
                <button type="button" style={btnG} onClick={() => setEditing(false)}>Keep as it is</button>
              </div>
              {refundWhy(form) && <div style={gray} role="status">{refundWhy(form)}</div>}
            </div>)}
          {d.amount_kobo > 0 && !editing && <>
            <div role="group" aria-label="How was it sent" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" aria-pressed={method === 'bank_transfer'} style={choice(method === 'bank_transfer')} onClick={() => setMethod('bank_transfer')}>Sent by transfer</button>
              <button type="button" aria-pressed={method === 'cash'} style={choice(method === 'cash')} onClick={() => setMethod('cash')}>Given in cash</button>
            </div>
            {needAccount && (
              <div><label style={lab} htmlFor="rf-from">Money was sent from</label>
                <select id="rf-from" style={inp} value={account} onChange={(e) => setAccount(e.target.value)}>
                  <option value="">Which account…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>)}
            <button type="button" style={disabled({ ...btnP, minHeight: 48, justifyContent: 'center' }, off)} disabled={off} onClick={finish}>
              <Check size={17} aria-hidden="true" /> Done: I have {method === 'cash' ? 'given' : 'sent'} {money(d.amount_kobo)}</button>
            <div style={gray}>{method === 'cash' ? 'Hand over the cash first.' : 'Send it from your bank first.'} This records the refund and clears the notice.</div>
          </>}
        </div>
        <Ledger rows={d.ledger} />
      </div>
    </div>
  )
}

const Tile = ({ label, kobo, note, colour }) => (
  <div style={{ ...card, flex: '1 1 200px' }}>
    <div style={{ ...gray, fontWeight: 700 }}>{label}</div>
    <div style={{ fontSize: 26, fontWeight: 800, color: colour }}>{money(kobo)}</div>
    <div style={{ ...gray, fontSize: 12.5 }}>{note}</div>
  </div>
)

function Rows({ empty, items }) {
  if (!items.length) return <div style={{ ...card, ...gray }}>{empty}</div>
  return (
    <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
      {items.map((x, i) => (
        <div key={x.key} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 16px', borderTop: i ? '1px solid #EEF0F4' : 0, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <strong style={{ color: ds.dark }}>{x.name}</strong>{x.room && <span style={gray}> · {x.room}</span>}
            <div style={gray}>{x.sub}</div>
          </div>
          <strong style={{ color: ds.dark, fontSize: 16 }}>{money(x.kobo)}</strong>
          {x.action}
        </div>))}
    </div>
  )
}

const people = (n) => `${n} guest${n === 1 ? '' : 's'}`

export default function RefundsModule() {
  const phone = useIsMobile()
  const pad = { padding: phone ? 16 : 28, fontFamily: ds.fontDm, display: 'grid', gap: 14, alignContent: 'start' }
  const [properties, setProperties] = useState(null)
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('to')
  const [open, setOpen] = useState(() => peekNav('hosp-refunds')?.open || '')
  const propertyId = useBranch(properties || [])
  const property = (properties || []).find((p) => p.id === propertyId)
  const setBranch = useBranchStore((s) => s.setBranch)
  const others = useRefundsWaiting(true).properties.filter((o) => o.property_id !== propertyId && o.waiting > 0)

  useEffect(() => { clearNav(); getProperties().then((p) => setProperties(p?.items || p || [])).catch((e) => setErr(hospError(e))) }, [])
  const load = useCallback(() => {
    if (!property?.id) return
    getRefunds(property.id).then(setD).catch((e) => setErr(hospError(e)))
  }, [property?.id])
  useEffect(() => { setD(null); load(); window.addEventListener('opsra:refunds-changed', load); return () => window.removeEventListener('opsra:refunds-changed', load) }, [load])

  if (open) return <div style={pad}><SendRefund rid={open} phone={phone} onBack={() => { setOpen(''); load() }} /></div>

  const t = d?.totals
  const tabs = [['to', 'To refund', d?.to_refund.length], ['staying', 'Still staying', d?.staying.length], ['done', 'Refunded', 0]]
  const rows = !d ? [] : tab === 'to'
    ? d.to_refund.map((x) => ({
      key: x.reservation_id, name: x.guest_name, room: x.room, kobo: x.amount_kobo,
      sub: [`${x.status === 'checked_out' ? 'Checked out' : x.status === 'no_show' ? 'No-show' : 'Cancelled'} ${when(x.ended)}`, x.asked_by && `asked by ${x.asked_by}`, !x.method && 'no account details yet', x.method === 'cash' && 'wants cash'].filter(Boolean).join(' · '),
      action: <button type="button" style={btnP} onClick={() => setOpen(x.reservation_id)}>Send refund</button>,
    }))
    : tab === 'staying'
      ? d.staying.map((x) => ({
        key: x.reservation_id, name: x.guest_name, room: x.room, kobo: x.amount_kobo, sub: `Due to check out ${x.check_out}. They may still spend it.`,
        action: <button type="button" style={btnG} onClick={() => goHosp('hosp-res', { tab: 'today', open: x.reservation_id })}>Open bill</button>,
      }))
      : d.refunded.map((x, i) => ({
        key: `${x.reservation_id}-${i}`, name: x.guest_name, room: x.room, kobo: x.amount_kobo,
        sub: [when(x.at), x.by && `by ${x.by}`, x.account ? `from ${x.account}` : x.method === 'cash' ? 'cash' : ''].filter(Boolean).join(' · '),
        action: <span style={{ color: '#14532D', fontWeight: 700 }}>Refunded</span>,
      }))

  return (
    <div style={pad}>
      <h2 style={{ margin: 0, color: ds.dark, fontSize: 22 }}>Refunds <span style={gray}>{property?.name}</span></h2>
      {err && <div style={errBox} role="alert">{err}</div>}
      {others.map((o) => {
        const name = (properties || []).find((p) => p.id === o.property_id)?.name
        return name && <button key={o.property_id} type="button" style={{ ...btnG, justifySelf: 'start' }} onClick={() => setBranch(o.property_id)}>{name} also has {o.waiting} to refund</button>
      })}
      {!d ? !err && <Loading list /> : <>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Tile label="To refund now" kobo={t.to_refund_kobo} note={`${people(d.to_refund.length)} who have left or cancelled`} colour="#B42318" />
          <Tile label="Held for guests still staying" kobo={t.staying_kobo} note={`${people(d.staying.length)} · not due until check-out`} colour="#8A5A00" />
          <Tile label="Refunded this month" kobo={t.month_kobo} note={`${t.month_count} refund${t.month_count === 1 ? '' : 's'}`} colour="#14532D" />
        </div>
        <div role="tablist" aria-label="Refunds" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {tabs.map(([id, text, n]) => <button key={id} type="button" role="tab" aria-selected={tab === id} style={choice(tab === id)} onClick={() => setTab(id)}>{text}{n ? ` (${n})` : ''}</button>)}
        </div>
        {tab === 'to' && <CautionReturns propertyId={property?.id} />}
        <Rows items={rows} empty={tab === 'to' ? 'No money to send back.' : tab === 'staying' ? 'No guest in the hotel has money left over.' : 'No refunds yet.'} />
      </>}
    </div>
  )
}
