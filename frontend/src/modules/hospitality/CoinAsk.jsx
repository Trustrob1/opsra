/**
 * frontend/src/modules/hospitality/CoinAsk.jsx
 * COINS-1 - the front desk has sold its game coins: send the used ones back and ask for a full set.
 */
import { useEffect, useState } from 'react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { getCoinDesk, askStore, hospError } from '../../services/hospitality.service'

const tap = { minHeight: 48 }
const field = { ...inp, ...tap, width: '100%', boxSizing: 'border-box', fontSize: 18, fontWeight: 800 }
const box = { border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 8 }

export default function CoinAskDialog({ property, onClose, onDone }) {
  const phone = useIsMobile()
  const [d, setD] = useState(null)
  const [used, setUsed] = useState('')
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  useEffect(() => { getCoinDesk(property.id).then((x) => { setD(x); setUsed(String(x.expected || 0)) }).catch((e) => setFail(hospError(e))) }, [property.id])
  const short = !!d && used !== '' && Number(used) < d.expected
  const over = !!d && Number(used) > d.expected
  const ready = !!d?.can_ask && used !== '' && !over && (!short || why.trim())
  const send = async () => {
    setBusy(true); setFail('')
    try {
      await askStore(property.id, { place: 'bar', lines: [{ product_id: d.product_id, quantity: d.batch, used_sent: Number(used), ...(short ? { used_reason: why.trim() } : {}) }] })
      onDone(`Asked the main store for ${d.batch} game coins.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title={d?.batch ? `Ask for ${d.batch} more coins` : 'Ask for more coins'} onClose={onClose} phone={phone} width={460}>
      <div style={{ display: 'grid', gap: 12 }}>
        {fail && <div style={errBox} role="alert">{fail}</div>}
        {!d ? (!fail && <Loading list />) : !d.can_ask ? (
          <p style={{ margin: 0, color: ds.dark }}>
            {d.waiting ? 'A coin request is already waiting for the store.' : d.on_way ? `${d.on_way} coins are on the way. Count them before you sell.` : d.left ? `You still have ${d.left} coins. Ask when they are all sold.` : 'Game coins are not set up yet.'}
          </p>
        ) : (
          <>
            {d.expected > 0 && (
              <div style={box}>
                <b style={{ color: ds.dark }}>1. Used coins going back</b>
                <span style={{ color: ds.gray, fontSize: 14 }}>Empty the game table, count the coins, and type the number.</span>
                <div><label style={lab} htmlFor="coin-used">Used coins you are sending</label>
                  <input id="coin-used" inputMode="numeric" style={field} value={used} onChange={(e) => setUsed(e.target.value.replace(/[^0-9]/g, ''))} /></div>
                {over && <span role="alert" style={{ color: '#9B1C1C', fontSize: 14 }}>Only {d.expected} used coins are due back.</span>}
                {short && <div><label style={lab} htmlFor="coin-why">Why are you sending {used || 0} of {d.expected}?</label>
                  <input id="coin-why" style={field} maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)} /></div>}
              </div>)}
            <div style={box}>
              <b style={{ color: ds.dark }}>{d.expected > 0 ? '2. ' : ''}New coins you are asking for</b>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Coins</span><b>{d.batch}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>You have now</span><span>{d.left}</span></div>
            </div>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !ready)} disabled={busy || !ready} onClick={send}>Send to the main store</button>
          </>)}
        <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>{d && !d.can_ask ? 'Close' : 'Cancel'}</button>
      </div>
    </Dialog>)
}
