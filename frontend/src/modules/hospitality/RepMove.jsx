/**
 * frontend/src/modules/hospitality/RepMove.jsx
 * REP-MOVE-1: a rep sends stock from their own front desk or bar to another sales place; a rep there counts and accepts
 * it. Used by Quick Sale and by the Receive stock tab.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, Check, Plus, Undo2, X } from 'lucide-react'
import Loading from '../../components/Loading'
import SearchPick from '../../components/SearchPick'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { num } from './stockUnits'
import { when } from './storeLogic'
import { cardTitle, countState, moveState } from './repMoveLogic'
import { getRepMoves, getRepMoveOptions, sendRepMove, acceptRepMove, takeBackRepMove, hospError } from '../../services/hospitality.service'

const tap = { minHeight: 44, boxSizing: 'border-box' }
const full = { ...inp, ...tap, width: '100%' }
const wide = { ...btnP, minHeight: 52, width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }
const name = { display: 'block', fontWeight: 700, color: ds.dark, fontSize: 14.5 }
const sub = { display: 'block', color: ds.gray, fontSize: 13 }
const box = { border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12 }

/** The moves waiting at or from this person's place, refreshed every half minute. */
export function useRepMoves(propertyId, on) {
  const [data, setData] = useState({ incoming: [], sent: [] })
  const load = useCallback(() => {
    if (!propertyId || !on) return
    getRepMoves(propertyId).then((d) => setData({ incoming: d?.incoming || [], sent: d?.sent || [] })).catch(() => {})
  }, [propertyId, on])
  useEffect(() => {
    setData({ incoming: [], sent: [] })
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000)
    return () => clearInterval(t)
  }, [load])
  return [data, load]
}

export function IncomingMoves({ cards, onPick }) {
  return cards.map((c) => (
    <div key={c.transfer_id} style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#FFF6E5', border: '1px solid #E9C46A', borderRadius: 14, padding: 14, marginBottom: 14 }}>
      <span style={{ flex: 1, minWidth: 0 }}><span style={name}>{cardTitle(c)} on the way from {c.from_name}</span><span style={sub}>Count before you sell.</span></span>
      <button type="button" style={{ ...btnP, ...tap, flex: 'none' }} onClick={() => onPick(c)}>Count</button>
    </div>))
}

export function SentMoves({ property, cards, onChanged }) {
  const [asking, setAsking] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const back = async (id) => {
    setBusy(true); setFail('')
    try { await takeBackRepMove(property.id, id); setAsking('') } catch (e) { setFail(hospError(e)) }
    setBusy(false); onChanged()
  }
  if (!cards.length) return null
  return (
    <section style={{ ...card, padding: 18, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, paddingBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>Sent, not yet accepted</h2>
        <span style={{ fontSize: 13.5, color: ds.gray }}>{cards.length} waiting</span>
      </div>
      {fail && <div style={{ ...errBox, marginBottom: 8 }} role="alert">{fail}</div>}
      {cards.map((c) => (
        <div key={c.transfer_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', borderTop: `1px solid ${ds.border}`, padding: '12px 0' }}>
          <span style={{ flex: '1 1 180px', minWidth: 0 }}>
            <span style={name}>{c.lines.map((l) => `${l.quantity_label} ${l.label}`).join(', ')}</span>
            <span style={sub}>To {c.to_name} · sent {when(c.sent_at)} by {c.mine ? 'you' : c.sent_by}</span>
            {c.short && <span style={{ ...sub, color: '#9B1C1C', fontWeight: 700 }}>Counted short. A manager sorts out what is missing.</span>}
          </span>
          {!c.short && (asking === c.transfer_id
            ? <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={disabled({ ...btnG, ...tap, color: '#9B1C1C' }, busy)} disabled={busy} onClick={() => back(c.transfer_id)}>Yes, take back</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setAsking('')}>Keep it</button></span>
            : <button type="button" style={{ ...btnG, ...tap, flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setFail(''); setAsking(c.transfer_id) }}><Undo2 size={16} aria-hidden="true" />Take back</button>)}
        </div>))}
    </section>)
}

export function MoveDialog({ property, onClose, onDone }) {
  const phone = useIsMobile()
  const [o, setO] = useState(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [rows, setRows] = useState([{ key: 1, item: '', qty: '' }])
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const next = useRef(2)
  useEffect(() => {
    getRepMoveOptions(property.id).then((d) => { setO(d); setFrom(d.from[0]?.id || '') }).catch((e) => setFail(hospError(e)))
  }, [property.id])
  const source = o?.from.find((p) => p.id === from)
  const items = source?.items || []
  const dest = (o?.to || []).filter((p) => p.id !== from)
  const { lines, over, ready, label } = moveState(items, rows)
  const change = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const send = async () => {
    setBusy(true); setFail('')
    try {
      const out = await sendRepMove(property.id, { from_location_id: from, to_location_id: to, lines })
      onDone(`Sent to ${out.to_name}. It counts there once someone accepts it.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title="Move stock" onClose={onClose} phone={phone} width={520}>
      {fail && <div style={{ ...errBox, marginBottom: 10 }} role="alert">{fail}</div>}
      {!o ? (!fail && <div style={{ color: ds.gray }}><Loading list /></div>) : !source ? <p style={{ color: ds.gray, margin: 0 }}>You have no front desk or bar stock to send from. Ask your manager.</p> : (
        <div style={{ display: 'grid', gap: 14 }}>
          <div><label style={lab} htmlFor="rm-from">From</label>
            {o.from.length > 1
              ? <select id="rm-from" style={full} value={from} onChange={(e) => { setFrom(e.target.value); setTo(''); setRows([{ key: next.current++, item: '', qty: '' }]) }}>{o.from.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              : <div id="rm-from" style={{ ...full, display: 'flex', alignItems: 'center', background: '#F7F8FA', color: ds.gray }}>{source.name} (your place)</div>}</div>
          <div><label style={lab} htmlFor="rm-to">To</label>
            <select id="rm-to" style={full} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose where it goes</option>{dest.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          {items.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>There is no stock at {source.name} to send.</p>}
          {rows.map((r, n) => {
            const it = items.find((i) => `${i.product_id}|${i.variant}` === r.item)
            return (
              <div key={r.key} style={{ ...box, display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 96px', gap: 10, alignItems: 'start' }}>
                <div style={{ minWidth: 0 }}><label style={lab} htmlFor={`rm-item-${r.key}`}>Item</label>
                  <SearchPick id={`rm-item-${r.key}`} style={{ ...inp, ...tap }} value={r.item} onChange={(v) => change(r.key, { item: v })} placeholder="Type an item name"
                    options={items.map((i) => ({ value: `${i.product_id}|${i.variant}`, label: i.label }))} /></div>
                <div><label style={lab} htmlFor={`rm-qty-${r.key}`}>How many</label>
                  <input id={`rm-qty-${r.key}`} inputMode="numeric" maxLength={7} style={{ ...full, borderColor: over.includes(r.key) ? '#9B1C1C' : ds.border }} value={r.qty} onChange={(e) => change(r.key, { qty: num(e.target.value, false) })} /></div>
                {it && <span style={{ gridColumn: '1 / -1', fontSize: 13, color: over.includes(r.key) ? '#9B1C1C' : ds.gray }}>You have {it.available.toLocaleString()}{it.unit === 'pcs' ? '' : ` ${it.unit}`} here.</span>}
                {rows.length > 1 && <button type="button" style={{ ...btnG, ...tap, gridColumn: '1 / -1', justifySelf: 'start', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><X size={14} aria-hidden="true" />Remove item {n + 1}</button>}
              </div>)
          })}
          <button type="button" style={{ ...btnG, ...tap, justifySelf: 'start', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setRows((rs) => [...rs, { key: next.current++, item: '', qty: '' }])}><Plus size={16} aria-hidden="true" />Add another item</button>
          <span style={{ fontSize: 13, color: ds.gray }}>The items leave your stock now. They count at the other place once someone there accepts them.</span>
          <button type="button" style={disabled(wide, busy || !ready || !to)} disabled={busy || !ready || !to} onClick={send}><ArrowRightLeft size={18} aria-hidden="true" />{busy ? 'Sending…' : label}</button>
        </div>)}
    </Dialog>)
}

export function AcceptDialog({ property, move, onClose, onDone }) {
  const phone = useIsMobile()
  const [got, setGot] = useState(() => Object.fromEntries(move.lines.map((l) => [l.line_id, String(l.quantity)])))
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const { lines, short, ready, label } = countState(move.lines, got, why)
  const accept = async () => {
    setBusy(true); setFail('')
    try {
      await acceptRepMove(property.id, { transfer_id: move.transfer_id, lines })
      onDone(short ? 'Saved. The manager has been told what is missing.' : 'Accepted. The stock is now yours to sell.')
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title="Accept stock" subtitle={`From ${move.from_name} · sent by ${move.sent_by || 'a colleague'}, ${when(move.sent_at)}`} onClose={onClose} phone={phone} width={520}>
      {fail && <div style={{ ...errBox, marginBottom: 10 }} role="alert">{fail}</div>}
      <div style={{ display: 'grid', gap: 12 }}>
        {move.lines.map((l) => (
          <div key={l.line_id} style={{ ...box, display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 110px', gap: 10, alignItems: 'end' }}>
            <span style={{ minWidth: 0 }}><span style={name}>{l.label}</span><span style={sub}>{l.quantity_label} sent to {move.to_name}</span></span>
            <div><label style={lab} htmlFor={`rm-got-${l.line_id}`}>I counted</label>
              <input id={`rm-got-${l.line_id}`} inputMode="numeric" maxLength={7} style={full} value={got[l.line_id]} onChange={(e) => setGot((g) => ({ ...g, [l.line_id]: num(e.target.value, false) }))} /></div>
          </div>))}
        {short
          ? <div><label style={lab} htmlFor="rm-why">Why is it short?</label>
            <input id="rm-why" style={full} maxLength={200} placeholder="e.g. one bottle broke" value={why} onChange={(e) => setWhy(e.target.value)} /></div>
          : <span style={{ fontSize: 13, color: ds.gray }}>If you count fewer, you will be asked why and the manager is told.</span>}
        <button type="button" style={disabled(wide, busy || !ready)} disabled={busy || !ready} onClick={accept}><Check size={18} aria-hidden="true" />{busy ? 'Saving…' : label}</button>
      </div>
    </Dialog>)
}
