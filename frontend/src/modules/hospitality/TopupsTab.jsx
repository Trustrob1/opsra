/**
 * frontend/src/modules/hospitality/TopupsTab.jsx
 * TOPUP-PANEL-1 - Reservations > Top-ups: the spending money guests add online. What is waiting for the desk to confirm,
 * what came in, what was not received and what is being returned. Confirm / Not received reuse the bank-transfer actions.
 */
import { useCallback, useEffect, useState } from 'react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnG, btnP, errBox } from '../inventory/stockUi'
import { getTopups, confirmBankPayment, rejectBankPayment, getBankProof, hospError } from '../../services/hospitality.service'
import { ReasonBox } from './GroupSend'
import { HAIR } from './toolbarStyles'
import { TABS, REJECT_PRESETS, money, standing, cards, toCsv, emptyText } from './topupsLogic'

const TONE = { warn: ['#FFF1D6', '#8A5A00'], good: ['#DDF3E6', '#136B3A'], bad: ['#FBE4E4', '#9B1C1C'] }
const COLS = '120px minmax(0,1fr) 80px 150px 100px minmax(0,1fr) 420px'
const stamp = (v) => {
  const t = new Date(v)
  if (Number.isNaN(t.getTime())) return ''
  const day = t.toDateString() === new Date().toDateString() ? 'Today' : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return `${day} ${t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}`
}
const nowrap = { whiteSpace: 'nowrap', flex: '0 0 auto', minHeight: 40, padding: '0 18px' }

function Pill({ s }) {
  const [bg, fg] = TONE[s.tone] || ['#EEF1F6', ds.dark]
  return <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 999, background: bg, color: fg, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{s.pill}</span>
}

export default function TopupsTab({ property, canAct, refreshKey, onOpen, onChanged, q = '' }) {
  const isMobile = useIsMobile()
  const [tab, setTab] = useState('waiting')
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(null)

  const load = useCallback(() => getTopups(property.id, tab).then((x) => { setData(x); setErr('') }).catch((e) => setErr(hospError(e))), [property.id, tab])
  useEffect(() => { setData(null); load() }, [load, refreshKey])

  const run = async (fn, ok) => {
    setBusy(true); setNote(''); setErr('')
    try { await fn(); setNote(ok); onChanged && onChanged(); await load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const confirm = (r) => run(() => confirmBankPayment(r.id), `${r.guest_name}'s spending money is on the bill as an advance.`)
  const reject = (reason) => run(async () => { await rejectBankPayment(rejecting.id, reason); setRejecting(null) }, 'The top-up was marked not received and the guest was told.')
  const receipt = async (r) => { try { const x = await getBankProof(r.id); window.open(x.url, '_blank', 'noopener') } catch (e) { setErr(hospError(e)) } }
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `top-ups-${tab}.csv`; a.click(); URL.revokeObjectURL(url)
  }

  const needle = q.trim().toLowerCase()
  const rows = (data?.rows || []).filter((r) => !needle || [r.guest_name, r.guest_phone, r.unit_number, r.reference].some((v) => String(v || '').toLowerCase().includes(needle)))
  const top = cards(data?.summary)

  const actions = (r) => {
    if (r.stage === 'waiting' && canAct) {
      return [
        r.has_proof && <button key="rc" type="button" style={{ ...btnG, ...nowrap }} onClick={() => receipt(r)}>See receipt</button>,
        <button key="ok" type="button" disabled={busy} style={{ ...btnP, ...nowrap }} onClick={() => confirm(r)}>Confirm {money(r.amount_kobo)}</button>,
        <button key="no" type="button" disabled={busy} style={{ ...btnG, ...nowrap, color: '#9B1C1C' }} onClick={() => setRejecting(r)}>Not received</button>]
    }
    if (r.stage === 'waiting') return null
    return <button type="button" style={{ ...btnG, ...nowrap }} onClick={() => onOpen(r.reservation_id)}>Open booking</button>
  }

  const guest = (r) => (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 15, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.guest_name}</div>
      <div style={{ fontSize: 13, color: ds.gray }}>{r.guest_phone || ''}</div>
    </div>)

  const wide = (r) => {
    const s = standing(r)
    return (
      <div key={r.id} style={{ display: 'grid', gridTemplateColumns: COLS, gap: 14, alignItems: 'center', padding: '12px 20px', borderBottom: `1px solid ${HAIR}`, background: r.stage === 'waiting' && r.claimed ? ds.mint : '#fff', color: ds.dark }}>
        <div style={{ fontSize: 13.5, color: ds.gray }}>{stamp(r.when)}</div>
        {guest(r)}
        <div style={{ fontSize: 15, fontWeight: 800 }}>{r.unit_number ? `Room ${r.unit_number}` : '—'}</div>
        <div style={{ fontSize: 14 }}>{r.how}</div>
        <div style={{ fontSize: 15, fontWeight: 800 }}>{money(r.amount_kobo)}</div>
        <div><Pill s={s} />{s.sub && <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 3 }}>{s.sub}</div>}</div>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>{actions(r)}</div>
      </div>)
  }

  const narrow = (r) => {
    const s = standing(r)
    const act = actions(r)
    return (
      <div key={r.id} style={{ padding: '12px 14px', borderBottom: `1px solid ${HAIR}`, display: 'grid', gap: 8, color: ds.dark }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>{guest(r)}<div style={{ fontSize: 17, fontWeight: 800, whiteSpace: 'nowrap' }}>{money(r.amount_kobo)}</div></div>
        <div style={{ fontSize: 13.5, color: ds.gray }}>{r.unit_number ? `Room ${r.unit_number} · ` : ''}{r.how} · {stamp(r.when)}</div>
        <div><Pill s={s} />{s.sub && <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 3 }}>{s.sub}</div>}</div>
        {act && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{act}</div>}
      </div>)
  }

  return (
    <div style={{ padding: isMobile ? 10 : 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      {note && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '10px 14px', marginBottom: 14, fontSize: 14 }}>{note}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0,1fr))', gap: 12, marginBottom: 14 }}>
        {top.map((c) => (
          <div key={c.key} style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 16, padding: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: ds.gray }}>{c.label}</div>
            <div style={{ fontSize: isMobile ? 22 : 26, fontWeight: 800, marginTop: 4, color: c.tone === 'warn' ? '#8A5A00' : ds.dark }}>{data ? c.value : '…'}</div>
            <div style={{ fontSize: 13, color: ds.gray, marginTop: 2 }}>{data ? c.sub : ''}</div>
          </div>))}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {TABS.map(([k, label]) => {
          const on = tab === k
          const n = data?.counts?.[k]
          return <button key={k} type="button" aria-pressed={on} onClick={() => setTab(k)}
            style={{ display: 'inline-flex', gap: 8, alignItems: 'center', border: `1.5px solid ${on ? ds.teal : ds.border}`, borderRadius: 999, padding: '7px 14px', fontSize: 14, fontWeight: 700, minHeight: 40, cursor: 'pointer', background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark }}>
            {label}{n != null && <span style={{ fontSize: 12.5, opacity: 0.8 }}>{n}</span>}</button>
        })}
        <span style={{ flex: 1 }} />
        {tab !== 'waiting' && <span style={{ fontSize: 13.5, color: ds.gray }}>Last {data?.days || 30} days</span>}
        <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={!rows.length} onClick={download}>Download list</button>
      </div>
      {rejecting && <div style={{ marginBottom: 12 }}><ReasonBox title={`Reject the top-up for ${rejecting.guest_name}?`}
        text={<span style={{ color: ds.dark, fontSize: 14.5 }}>Use this only if the money is not in your bank. The guest keeps their room and gets an email saying the top-up was not confirmed.</span>}
        presets={REJECT_PRESETS} confirm="Reject the top-up" keepLabel="Keep waiting" busy={busy} onConfirm={reject} onCancel={() => setRejecting(null)} /></div>}
      <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, overflow: 'hidden' }}>
        {!isMobile && (
          <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 14, padding: '10px 20px', background: '#F6F7FA', fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: ds.gray }}>
            <div>When</div><div>Guest</div><div>Room</div><div>Paid by</div><div>Amount</div><div>Where it stands</div><div />
          </div>)}
        {!data && !err && <div style={{ padding: 24, color: ds.gray }}><Loading icon="hotel" text="Opening Top-ups…" /></div>}
        {data && !rows.length && <div style={{ padding: 24, color: ds.gray, fontSize: 14.5 }}>{needle ? 'No top-up matches what you typed.' : emptyText(tab)}</div>}
        {rows.map(isMobile ? narrow : wide)}
      </div>
      <div style={{ fontSize: 13, color: ds.gray, marginTop: 10 }}>A guest in the hotel whose top-up transfer is waiting also shows the badge on their In house row in Bookings. Top-up money is not hotel revenue; it counts only when the guest spends it.</div>
    </div>)
}
