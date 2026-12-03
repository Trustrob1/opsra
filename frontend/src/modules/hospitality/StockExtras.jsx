/**
 * frontend/src/modules/hospitality/StockExtras.jsx
 * HOSP-5a - pack sizes (cartons), expiry tracking and the "Expiring soon" list for hotel stock items. Used on Restaurant & Bar > Stock.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getStockBatches, writeOffBatch, hospError } from '../../services/hospitality.service'
import { lab, inp, btnG, btnP, card, disabled } from '../inventory/stockUi'
import { UNITS } from './stockPack'

const tap = { minHeight: 44 }
export function PackFields({ idp, unit, value, onChange }) {
  const set = (k, x) => onChange({ ...value, [k]: x })
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginTop: 8 }}>
      <div style={{ width: 130 }}><label style={lab} htmlFor={`${idp}-pn`}>Pack name (optional)</label>
        <input id={`${idp}-pn`} style={{ ...inp, ...tap }} maxLength={20} placeholder="carton, sack" value={value.packName} onChange={(e) => set('packName', e.target.value)} /></div>
      <div style={{ width: 110 }}><label style={lab} htmlFor={`${idp}-ps`}>One pack holds</label>
        <input id={`${idp}-ps`} inputMode="decimal" style={{ ...inp, ...tap }} placeholder="12" value={value.packSize} onChange={(e) => set('packSize', e.target.value.replace(/[^0-9.]/g, ''))} /></div>
      <div style={{ width: 100 }}><label style={lab} htmlFor={`${idp}-pu`}>Unit</label>
        <select id={`${idp}-pu`} style={{ ...inp, ...tap }} value={value.packUnit} onChange={(e) => set('packUnit', e.target.value)}>{UNITS[unit].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44, color: ds.dark, fontSize: 14 }}>
        <input type="checkbox" checked={value.track} onChange={(e) => set('track', e.target.checked)} />Has an expiry date</label>
    </div>
  )
}

/** Batches that have expired or expire within a week, with a Write off button for managers and the storekeeper. */
export function ExpiryPanel({ property, canStock, setErr, onChanged, refreshKey }) {
  const [rows, setRows] = useState(null)
  const [confirmId, setConfirmId] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { getStockBatches(property.id, 7).then(setRows).catch(() => setRows([])) }, [property.id])
  useEffect(() => { load() }, [load, refreshKey])
  if (!rows || rows.length === 0) return null
  const when = (b) => (b.days_left < 0 ? `expired ${-b.days_left} day${b.days_left === -1 ? '' : 's'} ago` : b.days_left === 0 ? 'expires today' : `expires in ${b.days_left} day${b.days_left === 1 ? '' : 's'}`)
  const off = async (b) => {
    setBusy(true); setErr('')
    try { await writeOffBatch(b.id); setConfirmId(''); load(); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  return (
    <div style={{ ...card, padding: 14, borderColor: '#F3C98B', background: '#FFFBF2' }}>
      <div style={{ ...lab, marginBottom: 8, color: '#92400E' }}>Expiring soon</div>
      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map((b) => (
          <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div><strong style={{ color: ds.dark }}>{b.label}</strong> <span style={{ color: ds.gray, fontSize: 13.5 }}>· {b.quantity_label}{b.batch_ref ? ` · ${b.batch_ref}` : ''} · </span>
              <span style={{ color: b.status === 'expired' ? '#9B2C2C' : '#92400E', fontSize: 13.5, fontWeight: 600 }}>{when(b)}</span></div>
            {canStock && (confirmId === b.id
              ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13.5, color: ds.dark }}>Remove {b.quantity_label} from stock?</span>
                <button type="button" style={disabled({ ...btnP, minHeight: 40 }, busy)} disabled={busy} onClick={() => off(b)}>Write off</button>
                <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setConfirmId('')}>Keep</button></div>
              : <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setConfirmId(b.id)}>Write off</button>)}
          </div>))}
      </div>
    </div>
  )
}
