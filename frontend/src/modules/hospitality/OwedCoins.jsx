/**
 * frontend/src/modules/hospitality/OwedCoins.jsx
 * COINS-2 - free game coins a guest is still owed because the desk had none left at the time of sale.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, disabled, errBox } from '../inventory/stockUi'
import { getCoinDesk, giveOwedCoin, hospError } from '../../services/hospitality.service'

export default function OwedCoins({ property }) {
  const [owed, setOwed] = useState([])
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  useEffect(() => { getCoinDesk(property.id).then((d) => setOwed(d.owed || [])).catch(() => {}) }, [property.id])
  const give = async (id) => {
    setBusy(true); setFail('')
    try { setOwed((await giveOwedCoin(property.id, id)).owed || []) } catch (e) { setFail(hospError(e)) }
    setBusy(false)
  }
  if (!owed.length) return null
  return (
    <div style={{ ...card, display: 'grid', gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 17, color: ds.dark }}>Free coins owed to guests</h3>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {owed.map((o) => (
        <div key={o.order_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ color: ds.dark }}>Order #{o.number}{o.guest ? ` · ${o.guest}` : ''} · <b>{o.quantity}</b></span>
          <button type="button" style={disabled({ ...btnP, minHeight: 44 }, busy)} disabled={busy} onClick={() => give(o.order_id)}>Given to guest</button>
        </div>))}
    </div>)
}
