/**
 * frontend/src/modules/hospitality/OpeningStock.jsx
 * HOTEL-OPENING-STOCK-1: after approval the owner confirms what is in stock, branch by branch. Nothing is stock before Save.
 */
import { useState } from 'react'
import { Check, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { addOpeningStock, closeOpeningStock, hospError } from '../../services/hospitality.service'
import { keyOf, isBad, stockLines } from './openingStockLogic'

const KIND = { ingredient: 'Ingredient', drink: 'Drink', shop: 'Shop item', consumable: 'Room supply' }

export default function OpeningStock({ data, phone, onData, onDone }) {
  const branches = data.branches || []
  const [tab, setTab] = useState(branches.find((b) => b.items.length)?.id || branches[0]?.id)
  const [typed, setTyped] = useState({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const branch = branches.find((b) => b.id === tab) || branches[0]
  const lines = stockLines(branches, typed)
  const set = (item, k, v) => setTyped((all) => ({ ...all, [keyOf(branch.id, item)]: { ...all[keyOf(branch.id, item)], [k]: v } }))
  const bad = Object.values(typed).some((t) => isBad(t.qty) || isBad(t.cost))

  const save = async () => {
    if (bad) return setErr('Write quantities and costs as numbers, for example 25.')
    setBusy(true); setErr(''); setMsg('')
    try {
      const r = await addOpeningStock(lines)
      onData(r); setTyped({})
      if (r.saved) setMsg(`${r.saved} ${r.saved === 1 ? 'item' : 'items'} added to stock.`)
      if (r.failed?.length) setErr(r.failed.map((f) => `${f.item}: ${f.why}`).join(' '))
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const finish = async () => {
    setBusy(true); setErr('')
    try { await closeOpeningStock(); onDone() } catch (e) { setErr(hospError(e)); setBusy(false) }
  }

  const columns = phone ? '1fr 96px' : '2fr 1.5fr 150px 150px'
  const cell = { ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box' }
  const value = (item, k) => typed[keyOf(branch.id, item.product_id)]?.[k] ?? (k === 'qty' ? item.qty : '')

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <h2 style={{ margin: 0, fontSize: 22, color: ds.dark }}>Add your opening stock</h2>
      <div style={{ background: '#E5F4EA', color: '#1B7A43', borderRadius: 12, padding: '12px 14px', fontSize: 14, lineHeight: 1.4 }}>
        You are approved. Count what you have today, correct any number, then save. Numbers from your setup sheet are filled in{branches.length > 1 ? ` under ${branches[0].name}` : ''}.
      </div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14, fontWeight: 700 }}>{msg}</div>}
      <div style={card}>
        {branches.length > 1 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            {branches.map((b) => <button key={b.id} type="button" aria-pressed={b.id === branch.id} onClick={() => setTab(b.id)}
              style={{ minHeight: 40, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontWeight: 700, fontSize: 14, fontFamily: ds.fontDm,
                border: `1px solid ${b.id === branch.id ? ds.tealDark : ds.border}`, background: b.id === branch.id ? ds.tealDark : '#fff', color: b.id === branch.id ? '#fff' : ds.tealDark }}>{b.name}</button>)}
          </div>)}
        {!branch?.items.length ? <p style={{ color: ds.gray, margin: 0 }}>Every item here already has stock.</p> : (
          <>
            {!phone && <div style={{ display: 'grid', gridTemplateColumns: columns, gap: 12, fontSize: 13, color: ds.gray, fontWeight: 700, padding: '0 0 6px' }}><span>Item</span><span>Kind and unit</span><span>Have now</span><span>Cost each ₦ (optional)</span></div>}
            {branch.items.map((item) => (
              <div key={`${branch.id}:${item.product_id}`} style={{ display: 'grid', gridTemplateColumns: columns, gap: phone ? 10 : 12, alignItems: 'center', padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <b style={{ color: ds.dark }}>{item.name}</b>
                  {phone && <div style={{ fontSize: 13, color: ds.gray }}>{KIND[item.kind]} · {item.unit}</div>}
                </div>
                {!phone && <span style={{ fontSize: 14, color: ds.gray }}>{KIND[item.kind]} · {item.unit}</span>}
                <input aria-label={`Have now, ${item.name} (${item.unit})`} inputMode="decimal" placeholder="0" style={cell} value={value(item, 'qty')} onChange={(e) => set(item.product_id, 'qty', e.target.value)} />
                {!phone && <input aria-label={`Cost each ${item.unit}, ${item.name}`} inputMode="decimal" placeholder="0" style={cell} value={value(item, 'cost')} onChange={(e) => set(item.product_id, 'cost', e.target.value)} />}
              </div>))}
          </>)}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <button type="button" style={{ ...disabled(btnP, busy || !lines.length), display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto' }} disabled={busy || !lines.length} onClick={save}><Check size={18} aria-hidden="true" />{busy ? 'Saving…' : 'Save opening stock'}</button>
          <button type="button" style={{ ...btnG, display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto' }} disabled={busy} onClick={finish}><X size={18} aria-hidden="true" />{msg ? 'Done' : 'Skip for now'}</button>
        </div>
        <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>Blank or 0 adds nothing. Saved as opening stock in each branch’s store.</div>
      </div>
    </div>
  )
}
