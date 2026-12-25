/**
 * frontend/src/modules/hospitality/CorrectOrder.jsx
 * ORDER-CORR-1: cancel what was already sent, or correct a paid order. For every item taken off, staff say whether it was
 * returned to stock or wasted (nothing is chosen for them). The front desk sends it to a manager; a manager saves at once.
 */
import { useEffect, useMemo, useState } from 'react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { askOrderCorrection, getMenu, hospError, toNaira } from '../../services/hospitality.service'
import { buildBody, moneyLines, stockLines } from './correctionLogic'

const money = (k) => naira(toNaira(k))
const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]
const warn = { background: '#FDF3E1', color: '#7A4E00', borderRadius: 10, padding: '8px 10px', fontSize: 13.5, fontWeight: 600 }

/** mode: 'cancel' (everything off) | 'correct'. lineId: start with that one item taken off. */
export default function CorrectOrder({ order, property, accounts = [], mode = 'correct', lineId = '', onClose, onDone }) {
  const paid = order.status === 'paid'
  const open = order.status === 'open'
  const lines = useMemo(() => order.lines.filter((l) => l.status !== 'void'), [order.lines])
  const [state, setState] = useState(() => ({
    qty: Object.fromEntries(lines.filter((l) => mode === 'cancel' || l.id === lineId).map((l) => [l.id, 0])),
    went: {}, add: [], method: order.method || '',
  }))
  const [account, setAccount] = useState('')
  const [reason, setReason] = useState('')
  const [menu, setMenu] = useState([])
  const [seen, setSeen] = useState(null)               // the server's preview: {summary, manager}
  const [fail, setFail] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!open && mode === 'correct') getMenu(property.id, false, order.section_id || null).then(setMenu).catch(() => {}) }, [property.id, order.section_id, open, mode])

  const { body, missing, changed } = buildBody(lines, state, { paidMethod: paid ? order.method : null, account })
  const key = JSON.stringify(body)
  useEffect(() => {
    setSeen(null); setFail('')
    if (missing || !changed) return undefined
    let live = true
    const t = setTimeout(() => {
      askOrderCorrection(order.id, { ...JSON.parse(key), preview: true }).then((r) => { if (live) setSeen(r) }).catch((e) => { if (live) setFail(hospError(e)) })
    }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [order.id, key, missing, changed])

  const set = (patch) => setState((s) => ({ ...s, ...patch }))
  const step = (l, by) => set({ qty: { ...state.qty, [l.id]: Math.max(0, Math.min(99, (state.qty[l.id] ?? l.quantity) + by)) } })
  const send = async () => {
    setBusy(true); setFail('')
    try { onDone(await askOrderCorrection(order.id, { ...body, reason: reason.trim() })) } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  const off = busy || !seen || missing || !changed || reason.trim().length < 3
  const s = seen?.summary
  const pick = (on) => ({ ...btnG, minHeight: 40, justifyContent: 'center', fontSize: 13, ...(on ? { background: '#E8F0FD', borderColor: ds.teal, borderWidth: 2 } : {}) })
  const sq = { ...btnG, width: 42, minHeight: 40, justifyContent: 'center', padding: 0 }
  const title = mode === 'cancel' ? `Cancel order #${order.number}` : lineId ? 'Cancel item' : `Correct order #${order.number}`
  const methodWanted = state.method === 'bank_transfer' ? 'bank' : state.method === 'pos' ? 'pos' : ''
  const options = methodWanted ? accounts.filter((a) => a.kind === methodWanted) : []

  return (
    <div role="group" aria-label={title} style={{ marginTop: 14, border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10, background: '#fff' }}>
      <strong style={{ color: ds.dark }}>{title}</strong>
      {lines.filter((l) => !lineId || l.id === lineId).map((l) => {
        const q = state.qty[l.id] ?? l.quantity
        const sent = l.status !== 'new'
        const canStep = mode !== 'cancel' && sent
        return (
          <div key={l.id} style={{ display: 'grid', gap: 6, borderBottom: `1px solid ${ds.border}`, paddingBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: ds.dark, fontSize: 14 }}>
              <span style={{ flex: 1, minWidth: 0 }}><strong>{l.name}</strong>
                {q !== l.quantity && <span style={{ display: 'block', color: ds.gray, fontSize: 12.5 }}>was {l.quantity}, now {q}</span>}</span>
              {canStep ? <>
                <button type="button" style={sq} aria-label={`One less ${l.name}`} disabled={q <= 0} onClick={() => step(l, -1)}>−</button>
                <strong style={{ minWidth: 22, textAlign: 'center' }}>{q}</strong>
                <button type="button" style={sq} aria-label={`One more ${l.name}`} disabled={(open || l.comp || !l.menu_item_id) && q >= l.quantity} onClick={() => step(l, 1)}>+</button>
              </> : <strong>× {l.quantity}</strong>}
            </div>
            {sent && q < l.quantity && (
              <div role="group" aria-label={`What happened to ${l.name}`} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button type="button" aria-pressed={state.went[l.id] === true} style={pick(state.went[l.id] === true)} onClick={() => set({ went: { ...state.went, [l.id]: true } })}>Returned to stock</button>
                <button type="button" aria-pressed={state.went[l.id] === false} style={pick(state.went[l.id] === false)} onClick={() => set({ went: { ...state.went, [l.id]: false } })}>Wasted</button>
              </div>)}
          </div>)
      })}
      {!open && mode === 'correct' && (
        <div style={{ display: 'grid', gap: 6 }}>
          {state.add.map((a, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={i} style={{ display: 'flex', gap: 6 }}>
              <select aria-label="Item to add" style={{ ...inp, flex: 1, minHeight: 42, minWidth: 0 }} value={a.menu_item_id} onChange={(e) => set({ add: state.add.map((x, j) => (j === i ? { ...x, menu_item_id: e.target.value } : x)) })}>
                <option value="">Choose an item…</option>{menu.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
              <input aria-label="How many" type="number" min={1} max={99} style={{ ...inp, width: 70, minHeight: 42 }} value={a.quantity} onChange={(e) => set({ add: state.add.map((x, j) => (j === i ? { ...x, quantity: Math.max(1, Math.min(99, Number(e.target.value) || 1)) } : x)) })} />
              <button type="button" style={sq} aria-label="Don't add this" onClick={() => set({ add: state.add.filter((_, j) => j !== i) })}>×</button>
            </div>))}
          <button type="button" style={{ ...btnG, minHeight: 38, justifyContent: 'center', borderStyle: 'dashed' }} onClick={() => set({ add: [...state.add, { menu_item_id: '', quantity: 1 }] })}>+ Add an item</button>
        </div>)}
      {!open && mode === 'correct' && !lineId && (
        <button type="button" style={{ border: 0, background: 'none', padding: 0, justifySelf: 'start', font: 'inherit', fontSize: 13, fontWeight: 700, color: '#B42318', cursor: 'pointer', minHeight: 30 }}
          onClick={() => set({ qty: Object.fromEntries(lines.map((l) => [l.id, 0])), add: [] })}>Cancel the whole order instead</button>)}
      {paid && mode === 'correct' && order.method && (
        <div style={{ display: 'grid', gap: 6 }}>
          <span style={{ color: ds.gray, fontSize: 13 }}>Paid by</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {METHODS.map(([v, w]) => <button key={v} type="button" aria-pressed={state.method === v} style={pick(state.method === v)} onClick={() => { set({ method: v }); setAccount('') }}>{w}</button>)}
          </div>
          {options.length > 0 && <select aria-label="Which account" style={{ ...inp, minHeight: 42 }} value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">{methodWanted === 'bank' ? 'Which bank account…' : 'Which POS terminal…'}</option>{options.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>}
        </div>)}
      <input aria-label="Why is it being changed" placeholder="Why is it being changed?" maxLength={200} style={{ ...inp, minHeight: 42 }} value={reason} onChange={(e) => setReason(e.target.value)} />
      {missing && <div style={warn}>Say for each item taken off whether it was returned to stock or wasted.</div>}
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {s && (
        <div style={{ display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, color: ds.dark, fontSize: 17, fontWeight: 800 }}>
            <span>{s.kind === 'cancel' ? 'Order cancelled' : 'New total'}</span><span>{money(s.total_after_kobo)}</span></div>
          {stockLines(s.stock).map((w) => <span key={w} style={{ color: ds.gray, fontSize: 13 }}>{w}</span>)}
          {moneyLines(s.money, money).map((w) => <div key={w} style={warn}>{w}</div>)}
          {s.closed_day && <div style={warn}>{s.closed_day} is closed, so its figures will not change. This is recorded on the day it is approved.</div>}
        </div>)}
      <button type="button" style={disabled({ ...btnP, minHeight: 46, justifyContent: 'center' }, off)} disabled={off} onClick={send}>{seen?.manager ? (mode === 'cancel' ? 'Cancel the order' : 'Save the change') : 'Send to manager'}</button>
      <button type="button" style={{ ...btnG, minHeight: 42, justifyContent: 'center' }} onClick={onClose}>Keep it as it is</button>
    </div>
  )
}
