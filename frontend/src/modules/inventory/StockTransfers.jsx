/**
 * frontend/src/modules/inventory/StockTransfers.jsx
 * STOCK-3 — moving stock between locations. Move stock (managers): the goods leave the sending location at once and
 * show as "on the way" at the receiving one. Receive all or part when it arrives; anything that won't arrive can be
 * sent back (cancel). Everyone can see the list; only managers act (the server checks again).
 * STOCK-4 — out of a warehouse (anyone but the owner) Move stock asks the owner first: the goods are held at the
 * warehouse and the request shows in Requests; it is sent from there once approved.
 * MOVE-FORM-1 — each line picks the product from a dropdown (then size and units), shows what the From location has
 *   available for it, and blocks sending more than that; Add another product adds a line.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Plus, Trash2, Truck } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getTransfers, sendTransfer, receiveTransfer, cancelTransfer, stockError, pickStockProducts, getAvailability } from '../../services/inventory.service'
import StockModal from './StockModal'
import { card, lab, inp, btnP, btnG, disabled, errBox, units, sizeText, dateTime } from './stockUi'

let keySeq = 0
const newKey = () => `t${++keySeq}`
const emptyLine = () => ({ key: newKey(), product_id: '', title: '', sizes: [], variant: '', quantity: '' })   // MOVE-FORM-1
const STATUS = { in_transit: 'On the way', done: 'Arrived', cancelled: 'Cancelled' }
const TONE = { in_transit: ['#FFF3E0', '#C05A00'], done: ['#EEF9F1', '#1A7A40'], cancelled: [ds.light, ds.gray] }

export function MoveStock({ locations, sendTo, isOwner = false, isManager = false, preset, onClose, onDone }) {
  const act = (locations || []).filter((l) => l.is_active)
  const dest = (sendTo || locations || []).filter((l) => l.is_active)   // BRANCHES-3b: any branch can receive
  const [from, setFrom] = useState(() => preset?.location_id || act.find((l) => l.is_default)?.id || act[0]?.id || '')
  const [to, setTo] = useState(() => dest.find((l) => !l.is_default && l.id !== from)?.id || '')
  const [products, setProducts] = useState(null)      // MOVE-FORM-1: every product, for the dropdown
  const [lines, setLines] = useState(() => [{ ...emptyLine(), ...(preset?.product_id ? { product_id: preset.product_id, title: preset.title, sizes: preset.sizes || [], variant: preset.variant || '' } : {}) }])
  const [avail, setAvail] = useState({})               // {product_id: {variant: available}} at the From location
  const [availFor, setAvailFor] = useState('')         // which From location avail belongs to
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    pickStockProducts('', 500, true).then((r) => { if (live) setProducts(r?.items || []) }).catch(() => { if (live) setProducts([]) })
    return () => { live = false }
  }, [])

  const picked = lines.map((l) => l.product_id).filter(Boolean)
  const pickedKey = [...new Set(picked)].sort().join(',')
  useEffect(() => {
    if (!from || !pickedKey) return undefined
    let live = true
    getAvailability(from, pickedKey.split(','))
      .then((r) => { if (live) { setAvail(r?.products || {}); setAvailFor(from) } })
      .catch(() => { if (live) { setAvail({}); setAvailFor('') } })
    return () => { live = false }
  }, [from, pickedKey])

  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const chooseProduct = (key, id) => {
    const p = (products || []).find((x) => x.id === id)
    setLine(key, p ? { product_id: p.id, title: p.title, sizes: p.sizes, variant: p.sizes.length === 1 ? p.sizes[0] : '' }
      : { product_id: '', title: '', sizes: [], variant: '' })
  }
  const availableOf = (l) => {
    if (!l.product_id || availFor !== from) return null
    if (l.sizes.length && !l.variant) return null
    const row = avail[l.product_id] || {}
    return Number(row[l.variant || ''] ?? 0)
  }
  const fromLoc = act.find((l) => l.id === from)
  const toLoc = dest.find((l) => l.id === to)
  const betweenBranches = isManager && !!fromLoc?.property_id && !!toLoc?.property_id && fromLoc.property_id !== toLoc.property_id
  const needsOk = !isOwner && !betweenBranches && fromLoc?.kind === 'warehouse'   // STOCK-4; BRANCHES-3b
  const filled = lines.filter((l) => l.product_id)
  const total = filled.reduce((s, l) => s + (parseInt(l.quantity, 10) || 0), 0)
  const dupe = (() => {
    const seen = new Set()
    for (const l of filled) { const k = `${l.product_id}|${l.variant}`; if (l.variant || !l.sizes.length) { if (seen.has(k)) return l; seen.add(k) } }
    return null
  })()
  const tooMany = filled.find((l) => { const a = availableOf(l); return a !== null && /^\d+$/.test(l.quantity) && Number(l.quantity) > a })
  const ready = from && to && from !== to && filled.length > 0 && !dupe && !tooMany
    && filled.every((l) => /^\d+$/.test(l.quantity) && Number(l.quantity) > 0 && (!l.sizes.length || l.variant))
  const why = !from || !to ? 'Choose where the stock leaves from and where it goes.'   // HINT-1
    : from === to ? 'Choose two different locations.'
    : !filled.length ? 'Choose at least one product to send.'
    : filled.some((l) => l.sizes.length && !l.variant) ? 'Choose the size for every product.'
    : filled.some((l) => !/^\d+$/.test(l.quantity) || Number(l.quantity) <= 0) ? 'Enter how many units to send for every product.'
    : dupe ? `${dupe.title}${dupe.variant ? ` (${dupe.variant})` : ''} is listed twice. Put it on one line.`
    : tooMany ? `Only ${units(availableOf(tooMany))} ${tooMany.title}${tooMany.variant ? ` (${tooMany.variant})` : ''} available at ${fromLoc?.name || 'the sending location'}.`
    : ''

  const save = async () => {
    if (!ready || busy) return
    setBusy(true); setErr('')
    try {
      const out = await sendTransfer({
        from_location_id: from, to_location_id: to, note: note.trim() || null,
        lines: filled.map((l) => ({ product_id: l.product_id, variant: l.variant || null, quantity: Number(l.quantity) })),
      })
      if (out?.request) {
        const r = out.request
        onDone?.(`Asked the owner to approve moving ${units(r.units)} unit${r.units === 1 ? '' : 's'} from ${r.from_name} to ${r.to_name}. The goods are held until then.`, true)
        return
      }
      const t = out?.transfer || out
      onDone?.(`${units(t.units)} unit${t.units === 1 ? '' : 's'} on the way from ${t.from_name} to ${t.to_name}. Mark them received when they arrive.`)
    } catch (e) {
      setErr(stockError(e, 'Could not move the stock. Please try again.'))
      setBusy(false)
    }
  }
  const pick = (id, value, onChange, label, options) => (
    <div><label style={lab} htmlFor={id}>{label}</label>
      <select id={id} style={inp} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a location</option>
        {options.map((l) => <option key={l.id} value={l.id}>{l.name}{l.is_default ? ' (main)' : ''}</option>)}
      </select></div>
  )

  return (
    <StockModal title="Move stock" icon={Truck} onClose={onClose} busy={busy} width={760}
      footer={<>
        <span style={{ color: why && (filled.length || from === to) ? '#C05A00' : ds.gray, fontSize: 13.5, marginRight: 'auto' }}>{why && (filled.length || from === to) ? why : total ? `${units(total)} unit${total === 1 ? '' : 's'} to move` : 'Choose what you are sending'}</span>
        <button type="button" style={btnG} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" style={disabled(btnP, !ready || busy)} disabled={!ready || busy} onClick={save}>{busy ? 'Sending…' : needsOk ? 'Ask for approval' : 'Send stock'}</button>
      </>}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {dest.length < 2 || !act.length ? <p style={{ color: ds.gray, margin: 0 }}>Add a second location in Settings to move stock between them.</p> : <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 6 }}>
          {pick('mv-from', from, setFrom, 'From', act)}
          {pick('mv-to', to, setTo, 'To', dest)}
        </div>
        {from && from === to && <p role="alert" style={{ color: ds.red, fontSize: 13, margin: '0 0 8px' }}>Choose two different locations.</p>}
        <p style={{ color: needsOk ? '#C05A00' : ds.gray, fontSize: 12.5, margin: '0 0 14px' }}>{needsOk
          ? `${fromLoc.name} is a warehouse, so the owner approves this first. The goods are held there (nobody can sell them) until it is approved and sent.`
          : `The stock leaves ${fromLoc?.name || 'the sending location'} now and shows as on the way until it is received.`}</p>
        <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
          {lines.map((l, i) => {
            const a = availableOf(l)
            const over = a !== null && /^\d+$/.test(l.quantity) && Number(l.quantity) > a
            return (
              <div key={l.key} style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                  <div style={{ flex: '2 1 220px', minWidth: 0 }}><label style={lab} htmlFor={`mv-prod-${i}`}>Product</label>
                    <select id={`mv-prod-${i}`} style={inp} value={l.product_id} disabled={products === null} onChange={(e) => chooseProduct(l.key, e.target.value)}>
                      <option value="">{products === null ? 'Loading products…' : 'Choose a product'}</option>
                      {(products || []).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select></div>
                  <div style={{ flex: '1.5 1 180px', minWidth: 0 }}><label style={lab} htmlFor={`mv-size-${i}`}>Size</label>
                    {l.sizes.length > 0 ? (
                      <select id={`mv-size-${i}`} style={{ ...inp, borderColor: l.variant ? ds.border : ds.accent }} value={l.variant} onChange={(e) => setLine(l.key, { variant: e.target.value })}>
                        <option value="">Choose the size</option>
                        {l.sizes.map((sz) => {
                          const n = availFor === from ? Number((avail[l.product_id] || {})[sz] ?? 0) : null
                          return <option key={sz} value={sz}>{sz}{n !== null ? ` (${units(n)} available)` : ''}</option>
                        })}
                      </select>
                    ) : <div id={`mv-size-${i}`} style={{ ...inp, display: 'flex', alignItems: 'center', color: ds.gray, background: '#F7F8FA' }}>{l.product_id ? 'One size' : '—'}</div>}
                  </div>
                  <div style={{ flex: '0 1 100px', minWidth: 80 }}><label style={lab} htmlFor={`mv-qty-${i}`}>Units</label>
                    <input id={`mv-qty-${i}`} style={{ ...inp, borderColor: over ? ds.red : ds.border }} inputMode="numeric" value={l.quantity} maxLength={7}
                      aria-invalid={over} aria-describedby={`mv-av-${i}`}
                      onChange={(e) => setLine(l.key, { quantity: e.target.value.replace(/\D/g, '') })} /></div>
                  <button type="button" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1 && !l.product_id}
                    onClick={() => setLines((ls) => (ls.length === 1 ? [emptyLine()] : ls.filter((x) => x.key !== l.key)))}
                    style={{ ...btnG, minHeight: 42, padding: '0 12px' }}><Trash2 size={16} /></button>
                </div>
                <div id={`mv-av-${i}`} aria-live="polite" style={{ fontSize: 13, marginTop: 8, color: over ? ds.red : a === 0 ? '#C05A00' : ds.gray }}>
                  {a === null ? (l.product_id && l.sizes.length && !l.variant ? `Choose a size to see what ${fromLoc?.name || 'the sending location'} has.` : '')
                    : over ? `Only ${units(a)} available at ${fromLoc?.name}. Lower the units.`
                    : `${units(a)} available at ${fromLoc?.name}.`}
                </div>
              </div>
            )
          })}
        </div>
        <button type="button" style={{ ...btnG, justifySelf: 'start' }} onClick={() => setLines((ls) => [...ls, emptyLine()])}>
          <Plus size={16} />Add another product</button>
        <div style={{ marginTop: 14 }}><label style={lab} htmlFor="mv-note">Note (optional)</label>
          <input id="mv-note" style={inp} maxLength={300} placeholder="e.g. driver's name or waybill" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </>}
    </StockModal>
  )
}

function TransferCard({ t, canManage, onChanged, onError }) {
  const [open, setOpen] = useState(false)
  const [qty, setQty] = useState({})
  const [busy, setBusy] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const live = t.status === 'in_transit'
  const [bg, fg] = TONE[t.status] || TONE.cancelled
  const startReceive = () => { setQty(Object.fromEntries(t.lines.map((l) => [l.id, String(l.left)]))); setOpen(true) }
  const entered = t.lines.map((l) => ({ line_id: l.id, quantity: Number(qty[l.id] || 0) }))
  const valid = t.lines.every((l) => /^\d*$/.test(qty[l.id] ?? '') && Number(qty[l.id] || 0) <= l.left)
  const any = entered.some((x) => x.quantity > 0)

  const run = async (kind, fn) => {
    setBusy(kind); onError('')
    try { await fn(); setOpen(false); setConfirmCancel(false); onChanged() } catch (e) { onError(stockError(e, 'Could not save. Please try again.')) } finally { setBusy('') }
  }
  return (
    <div style={{ ...card, padding: 16, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ color: ds.dark, display: 'inline-flex', alignItems: 'center', gap: 6 }}>{t.from_name}<ArrowRight size={15} color={ds.gray} />{t.to_name}</b>
        <span style={{ padding: '2px 10px', borderRadius: 999, background: bg, color: fg, fontSize: 12, fontWeight: 700 }}>{STATUS[t.status] || t.status}</span>
        <span style={{ marginLeft: 'auto', color: ds.gray, fontSize: 13 }}>Sent {dateTime(t.sent_at)}{t.sent_by_name ? ` by ${t.sent_by_name}` : ''}</span>
      </div>
      {t.note && <div style={{ color: ds.gray, fontSize: 13.5 }}>{t.note}</div>}
      <div style={{ display: 'grid', gap: 6 }}>
        {t.lines.map((l) => (
          <div key={l.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 14, color: ds.dark }}>
            <span style={{ flex: '1 1 200px' }}>{l.title} · {sizeText(l.variant)}</span>
            <span style={{ color: ds.gray }}>{units(l.quantity)} sent{l.received ? ` · ${units(l.received)} arrived` : ''}{l.cancelled ? ` · ${units(l.cancelled)} sent back` : ''}{live && l.left ? ` · ${units(l.left)} on the way` : ''}</span>
            {open && l.left > 0 && (
              <input aria-label={`Units of ${l.title} ${sizeText(l.variant)} that arrived`} style={{ ...inp, width: 90 }} inputMode="numeric" maxLength={7}
                value={qty[l.id] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value.replace(/\D/g, '') }))} />
            )}
          </div>
        ))}
      </div>
      {!live && t.closed_at && <div style={{ color: ds.gray, fontSize: 12.5 }}>Closed {dateTime(t.closed_at)}{t.closed_by_name ? ` by ${t.closed_by_name}` : ''}</div>}
      {live && canManage && (
        open ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {!valid && <span role="alert" style={{ color: ds.red, fontSize: 13, flexBasis: '100%' }}>A number is more than what's still on the way.</span>}
            {valid && !any && !busy && <span role="status" style={{ color: ds.gray, fontSize: 13, flexBasis: '100%' }}>Enter how many units arrived to mark it received.</span>}
            <button type="button" style={disabled(btnP, !!busy || !valid || !any)} disabled={!!busy || !valid || !any}
              onClick={() => run('recv', () => receiveTransfer(t.id, { lines: entered }))}>{busy === 'recv' ? 'Saving…' : 'Mark received'}</button>
            <button type="button" style={disabled(btnG, !!busy || !valid)} disabled={!!busy || !valid}
              onClick={() => run('rest', () => receiveTransfer(t.id, { lines: entered, cancel_rest: true }))}>Received; send the rest back</button>
            <button type="button" style={btnG} disabled={!!busy} onClick={() => setOpen(false)}>Close</button>
          </div>
        ) : confirmCancel ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ color: ds.dark, fontWeight: 600 }}>Send the {units(t.units_left)} unit{t.units_left === 1 ? '' : 's'} still on the way back to {t.from_name}?</span>
            <button type="button" style={disabled(btnP, !!busy)} disabled={!!busy} onClick={() => run('cancel', () => cancelTransfer(t.id))}>{busy === 'cancel' ? 'Saving…' : 'Yes, cancel the move'}</button>
            <button type="button" style={btnG} disabled={!!busy} onClick={() => setConfirmCancel(false)}>Keep it</button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {t.can_receive !== false && <button type="button" style={btnP} onClick={startReceive}>Receive</button>}
            {t.can_cancel !== false && <button type="button" style={btnG} onClick={() => setConfirmCancel(true)}>Cancel move</button>}
          </div>
        )
      )}
    </div>
  )
}

export default function StockTransfers({ canManage, onChanged, reloadKey }) {
  const [status, setStatus] = useState('in_transit')
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => getTransfers(status || undefined)
    .then((r) => { setList(r?.transfers || []); setErr('') })
    .catch((e) => { setErr(stockError(e, 'Could not load stock moves. Please refresh.')); setList((l) => l || []) }), [status])
  useEffect(() => { load() }, [load, reloadKey])
  const chip = (v, text) => (
    <button key={v || 'all'} type="button" aria-pressed={status === v} onClick={() => setStatus(v)}
      style={{ padding: '0 12px', minHeight: 34, borderRadius: 999, border: `1.5px solid ${status === v ? ds.teal : ds.border}`, background: status === v ? ds.mint : '#fff', color: ds.dark, fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: ds.fontDm }}>{text}</button>
  )
  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 900 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {chip('in_transit', 'On the way')}{chip('done', 'Arrived')}{chip('cancelled', 'Cancelled')}{chip('', 'All')}
      </div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {!list && <p style={{ color: ds.gray }}><Loading list /></p>}
      {list && list.length === 0 && !err && (
        <div style={{ ...card, textAlign: 'center', padding: 32 }}>
          <Truck size={28} color={ds.teal} />
          <p style={{ color: ds.dark, fontWeight: 600, margin: '10px 0 4px' }}>{status === 'in_transit' ? 'Nothing on the way' : 'No stock moves here'}</p>
          <p style={{ color: ds.gray, margin: 0 }}>{canManage ? 'Use Move stock to send goods from one location to another, for example from the warehouse to a showroom.' : 'Stock moved between your locations shows here.'}</p>
        </div>
      )}
      {(list || []).map((t) => (
        <TransferCard key={`${t.id}-${t.status}-${t.units_left}`} t={t} canManage={canManage} onError={setErr}
          onChanged={() => { load(); onChanged?.() }} />
      ))}
    </div>
  )
}
