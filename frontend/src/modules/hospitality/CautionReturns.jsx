/** CAUTION-1: deposits waiting to go back to guests, on the Refunds screen. */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { cautionReturned, getCautionReturns, hospError } from '../../services/hospitality.service'
import { money } from './refundMoney'

export default function CautionReturns({ propertyId }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [ask, setAsk] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { if (propertyId) getCautionReturns(propertyId).then(setD).catch(() => setD(null)) }, [propertyId])
  useEffect(() => { setD(null); setErr(''); setAsk(''); load(); window.addEventListener('opsra:refunds-changed', load); return () => window.removeEventListener('opsra:refunds-changed', load) }, [load])
  if (!d || (!d.to_return.length && !d.held_count)) return null
  const sent = async (x, method) => {
    setBusy(true); setErr('')
    try { await cautionReturned(x.reservation_id, { amount_kobo: x.amount_kobo, method }); setAsk(''); window.dispatchEvent(new Event('opsra:refunds-changed')) }
    catch (e) { setErr(hospError(e)); load() } finally { setBusy(false) }
  }
  return (
    <section style={{ ...card, display: 'grid', gap: 10 }} aria-label="Caution deposits">
      <h3 style={{ margin: 0, fontSize: 16, color: ds.dark }}>Caution deposits</h3>
      <p style={{ margin: 0, fontSize: 13.5, color: ds.gray }}>Held for guests still booked or staying: <b>{money(d.held_kobo)}</b> ({d.held_count}).{d.to_return.length ? '' : ' None to send back.'}</p>
      {err && <div style={errBox} role="alert">{err}</div>}
      {d.to_return.map((x) => (
        <div key={x.reservation_id} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
          <div style={{ flex: '1 1 220px' }}>
            <b style={{ color: ds.dark }}>{x.guest_name} · Room {x.room}</b>
            <div style={{ fontSize: 13, color: ds.gray }}>{x.account_number ? `${x.bank_name} · ${x.account_number} · ${x.account_name}` : `${x.status === 'checked_out' ? 'Checked out' : 'Booking cancelled or not arrived'}${x.guest_phone ? ` · ${x.guest_phone}` : ''}`}</div>
          </div>
          <b style={{ color: '#B42318' }}>{money(x.amount_kobo)}</b>
          {ask === x.reservation_id ? <>
            <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => sent(x, 'bank_transfer')}>Sent by transfer</button>
            <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => sent(x, 'cash')}>Given in cash</button>
            <button type="button" style={btnG} onClick={() => setAsk('')}>Back</button>
          </> : <button type="button" style={btnP} onClick={() => setAsk(x.reservation_id)}>Done</button>}
        </div>))}
    </section>)
}
