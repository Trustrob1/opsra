/**
 * frontend/src/pages/RoomApprovePage.jsx
 * ROOMPIN-1 - the room guest opens the link in their email: someone at the restaurant or bar wants to charge an order to their room. Approve or decline.
 * No login: the long link is the key, it works once and expires after 10 minutes. It shows no bill and no personal details.
 */
import { useEffect, useState } from 'react'
import { getApproval, decideApproval, stayError } from '../services/stay.service'
import { T, sh, Icon, Screen, TopBar, Notice } from './guestKit'

const naira = (k) => `₦${(Number(k || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const { MUTE, LINE, GOOD, GOODS, BAD } = T

export default function RoomApprovePage({ token }) {
  const [v, setV] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { document.title = 'Approve a charge to your room' }, [])
  useEffect(() => { getApproval(token).then(setV).catch((e) => setErr(stayError(e, 'This link is not working. It may be too old.'))) }, [token])
  const decide = async (yes) => {
    setBusy(true); setErr('')
    try { setV(await decideApproval(token, yes)) } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  if (err && !v) return <Screen><div style={{ ...sh.card, marginTop: 40 }} role="alert">{err}</div></Screen>
  if (!v) return <Screen><div style={{ padding: '60px 6px', color: MUTE }}>Loading…</div></Screen>
  const open = v.status === 'awaiting_approval'
  const done = v.status === 'waiting' || v.status === 'confirmed'
  const gone = v.status === 'expired' ? 'This request ran out of time. Nothing was charged.' : v.status === 'declined' ? 'You said no. Nothing was charged.' : v.status === 'cancelled' ? 'The visitor cancelled it. Nothing was charged.' : ''
  return (
    <Screen>
      <TopBar title="Charge to your room?" sub={v.hotel} />
      {open && (
        <div style={{ ...sh.card, padding: 18 }}>
          <div style={{ lineHeight: 1.5 }}><b>{v.by || 'Someone'}</b> is at <b>{v.place || 'the hotel'}</b> and wants to put this order on your room bill.</div>
          <div style={{ margin: '14px 0', paddingTop: 12, borderTop: `1px solid ${LINE}` }}>
            {(v.lines || []).map((l, i) => <div key={i} style={{ padding: '3px 0', fontWeight: 600 }}>{l.quantity} × {l.name}</div>)}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, marginTop: 10 }}><span>Total</span><span>{naira(v.total_kobo)}</span></div>
          </div>
          <Notice kind="warn">Only say yes if you know this person. You pay for it at check-out.</Notice>
          {err && <Notice kind="err">{err}</Notice>}
          <button type="button" disabled={busy} style={{ ...sh.primary, opacity: busy ? 0.6 : 1 }} onClick={() => decide(true)}>Yes, charge it to my room</button>
          <button type="button" disabled={busy} style={{ ...sh.ghost, color: BAD, marginTop: 10 }} onClick={() => decide(false)}>No, do not charge it</button>
        </div>
      )}
      {done && (
        <div style={{ ...sh.card, padding: 22, textAlign: 'center' }}>
          <span style={{ width: 64, height: 64, borderRadius: '50%', background: GOODS, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Icon n="check" size={32} color={GOOD} w={2.4} /></span>
          <div style={{ fontWeight: 800, fontSize: 20, marginTop: 14 }}>Approved</div>
          <div style={{ color: MUTE, marginTop: 6, lineHeight: 1.45 }}>The team will confirm the order and put {naira(v.total_kobo)} on your room bill.</div>
        </div>
      )}
      {!open && !done && <div style={{ ...sh.card, padding: 18 }} role="status">{gone || 'This request is closed.'}</div>}
    </Screen>
  )
}
