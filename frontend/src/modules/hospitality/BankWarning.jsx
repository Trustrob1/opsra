/**
 * frontend/src/modules/hospitality/BankWarning.jsx
 * HOTEL-BANK-1: Home warns owners and managers until every branch has a bank account.
 */
import { useEffect, useState } from 'react'
import { CircleAlert, Plus } from 'lucide-react'
import { ds } from '../../utils/ds'
import { btnP } from '../inventory/stockUi'
import { getPaymentAccounts } from '../../services/hospitality.service'
import { missingBank } from './bankLogic'

export default function BankWarning({ properties, phone, onAdd }) {
  const [missing, setMissing] = useState([])
  const ids = (properties || []).map((p) => p.id).join(',')

  useEffect(() => {
    let live = true
    Promise.all(properties.map((p) => getPaymentAccounts(p.id, true).catch(() => null)))
      .then((lists) => { if (live) setMissing(missingBank(properties, lists)) })
    return () => { live = false }
  }, [ids])   // eslint-disable-line react-hooks/exhaustive-deps

  if (!missing.length) return null
  return (
    <div role="alert" style={{ background: '#FFF6E4', border: '2px solid #E0A93B', borderRadius: 14, padding: '14px 16px', marginBottom: 16 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <CircleAlert size={24} aria-hidden="true" style={{ flex: '0 0 auto', color: '#8A5300' }} />
        <div>
          <b style={{ fontSize: 17, color: ds.dark }}>Setup not finished: add a bank account</b>
          <div style={{ fontSize: 14, color: '#6E4200', marginTop: 3, lineHeight: 1.4 }}>Do this before you take bookings or payments, so every transfer is matched to the right account.</div>
        </div>
      </div>
      {missing.map((p, i) => (
        <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderBottom: i < missing.length - 1 ? '1px solid #F2DFB5' : 'none' }}>
          <b style={{ flex: '1 1 120px', fontSize: 15, color: ds.dark }}>{p.name}</b>
          <span style={{ background: '#FDE7E7', color: '#9B1C1C', borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}>No bank account</span>
          <button type="button" style={{ ...btnP, minHeight: 44, display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center', ...(phone ? { width: '100%' } : {}) }} onClick={() => onAdd(p.id)}><Plus size={18} aria-hidden="true" />Add bank account</button>
        </div>))}
    </div>)
}
