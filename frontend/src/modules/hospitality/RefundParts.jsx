/**
 * REFUND-1: the amount owed, the guest's ledger and the form for where the money should go.
 */
import { ds } from '../../utils/ds'
import { lab, inp } from '../inventory/stockUi'
import { money } from './refundMoney'

export function Owed({ label, kobo }) {
  return (
    <div style={{ background: '#FFF4DC', border: '1px solid #E5C27A', borderRadius: 14, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <span style={{ flex: 1, fontWeight: 700, fontSize: 15, color: ds.dark }}>{label}</span>
      <strong style={{ fontSize: 26, color: ds.dark }}>{money(kobo)}</strong>
    </div>
  )
}

export function Ledger({ rows }) {
  if (!rows?.length) return null
  const grid = { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 84px 84px 84px', gap: 8, padding: '8px 12px', fontSize: 13.5, color: ds.dark }
  return (
    <div role="table" aria-label="Guest ledger" style={{ border: '1px solid #E1E5EC', borderRadius: 12, overflow: 'hidden', background: '#fff' }}>
      <div role="row" style={{ ...grid, background: '#F6F7FA', fontSize: 12, fontWeight: 700, color: ds.gray }}>
        <span role="columnheader">Item</span><span role="columnheader" style={{ textAlign: 'right' }}>Charge</span><span role="columnheader" style={{ textAlign: 'right' }}>Paid in</span><span role="columnheader" style={{ textAlign: 'right' }}>Left</span>
      </div>
      {rows.map((x, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <div role="row" key={i} style={{ ...grid, borderTop: '1px solid #EEF0F4' }}>
          <span role="cell">{x.title}<span style={{ display: 'block', fontSize: 12, color: ds.gray }}>{x.date}</span></span>
          <span role="cell" style={{ textAlign: 'right' }}>{x.charge_kobo ? money(x.charge_kobo) : '—'}</span>
          <span role="cell" style={{ textAlign: 'right' }}>{x.paid_kobo ? money(x.paid_kobo) : '—'}</span>
          <span role="cell" style={{ textAlign: 'right', fontWeight: 700 }}>{money(x.left_kobo)}</span>
        </div>))}
    </div>
  )
}

export const choice = (on) => ({ minHeight: 40, padding: '0 16px', borderRadius: 999, border: `1px solid ${on ? '#2467E3' : '#D5DCE9'}`, background: on ? '#E2ECFD' : '#fff', fontWeight: 700, fontSize: 14, color: ds.dark, cursor: 'pointer', fontFamily: 'inherit' })

export function RefundForm({ value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch })
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <strong style={{ color: ds.dark, fontSize: 15 }}>How should the money go back?</strong>
      <div role="group" aria-label="How should the money go back" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" aria-pressed={value.method === 'transfer'} style={choice(value.method === 'transfer')} onClick={() => set({ method: 'transfer' })}>Bank transfer</button>
        <button type="button" aria-pressed={value.method === 'cash'} style={choice(value.method === 'cash')} onClick={() => set({ method: 'cash' })}>Cash</button>
      </div>
      {value.method === 'transfer' ? <>
        <div><label style={lab} htmlFor="rf-bank">Bank</label><input id="rf-bank" style={inp} maxLength={80} value={value.bank_name} onChange={(e) => set({ bank_name: e.target.value })} placeholder="For example: GTBank" /></div>
        <div><label style={lab} htmlFor="rf-num">Account number</label><input id="rf-num" style={inp} inputMode="numeric" maxLength={24} value={value.account_number} onChange={(e) => set({ account_number: e.target.value })} /></div>
        <div><label style={lab} htmlFor="rf-name">Account name</label><input id="rf-name" style={inp} maxLength={120} value={value.account_name} onChange={(e) => set({ account_name: e.target.value })} /></div>
      </> : <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>A manager hands over the cash and records it.</p>}
    </div>
  )
}
