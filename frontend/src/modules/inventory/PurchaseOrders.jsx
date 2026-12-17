/**
 * frontend/src/modules/inventory/PurchaseOrders.jsx
 * PO-1 — Inventory > Orders: what you ordered from suppliers. A list on the left, one order on the right. Make an order
 * (draft, or placed straight away), receive a delivery in parts (adds the stock at the order's location), close an order
 * whose rest is not coming, or cancel one before anything arrived. Also keeps the supplier list.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Mail, MessageCircle, Plus, Printer, Trash2, Wand2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import {
  getSuppliers, createSupplier, updateSupplier, getPurchaseOrders, getPurchaseOrder, createPurchaseOrder, updatePurchaseOrder,
  orderPurchaseOrder, receivePurchaseOrder, closePurchaseOrder, cancelPurchaseOrder, stockError,
  getReorderSuggestions,
} from '../../services/inventory.service'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, naira, sizeText, units } from './stockUi'
import { ProductSearch } from './StockForms'
import BillForm from '../accounts/BillForm'   // ACCOUNTS-2: supplier bills live in Accounts; the same form opens here
import { getExpenseSetup } from '../../services/expenses.service'
import { useIsMobile } from '../../hooks/useIsMobile'
import { printOrder, whatsappLink, mailLink } from './printOrder'
import { getInvoiceSettings } from '../../services/invoices.service'

const STATUS = {
  draft: ['Draft', '#F6F7FA', '#5B6270'], ordered: ['Ordered', '#E4EDFD', '#1F54B8'], part_received: ['Part received', '#FFF3E0', '#9A4A00'],
  received: ['Received', '#EAF7EE', '#1A7A40'], cancelled: ['Cancelled', '#FDECEC', '#B3261E'],
}
const Pill = ({ s }) => {
  const [t, bg, fg] = STATUS[s] || STATUS.draft
  return <span style={{ display: 'inline-block', alignSelf: 'flex-start', lineHeight: 1.2, padding: '4px 12px', borderRadius: 999, background: bg, color: fg, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{t}</span>
}
const niceDate = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const head = { fontSize: 12, fontWeight: 700, color: ds.gray, letterSpacing: 0.5, textTransform: 'uppercase' }
let seq = 0
const key = () => `po${++seq}`

export default function PurchaseOrders({ locations, onChanged }) {
  const [list, setList] = useState(null)
  const [suppliers, setSuppliers] = useState([])
  const [sel, setSel] = useState('')
  const [detail, setDetail] = useState(null)
  const [mode, setMode] = useState('view')   // view | new | edit | suppliers
  const [business, setBusiness] = useState('')
  const [canBill, setCanBill] = useState(false)      // only those who may record bills see the button
  const [billFor, setBillFor] = useState(null)       // { po_id, supplier_id, amount }
  const isMobile = useIsMobile()
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  const loadList = useCallback(() => getPurchaseOrders().then((r) => setList(r?.items || [])).catch((e) => { setList([]); setErr(stockError(e)) }), [])
  const loadSuppliers = useCallback(() => getSuppliers().then((r) => setSuppliers(r?.items || [])).catch(() => setSuppliers([])), [])
  useEffect(() => { getExpenseSetup().then((s) => setCanBill(!!s.me.bills_record)).catch(() => setCanBill(false)) }, [])
  useEffect(() => { loadList(); loadSuppliers(); getInvoiceSettings().then((x) => setBusiness(x?.business_name || '')).catch(() => {}) }, [loadList, loadSuppliers])
  useEffect(() => {
    if (!sel) return undefined
    let live = true
    getPurchaseOrder(sel).then((d) => { if (live) setDetail(d) }).catch((e) => { if (live) setErr(stockError(e)) })
    return () => { live = false }
  }, [sel])

  const open = (id) => { setSel(id); setMode('view'); setErr(''); setMsg(''); setDetail((d) => (d?.id === id ? d : null)) }
  const changed = (order, text) => { setDetail(order); setSel(order.id); setMode('view'); setErr(''); setMsg(text || ''); loadList(); onChanged?.() }
  const activeSuppliers = suppliers.filter((s) => s.is_active)

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
      <div style={{ ...card, display: 'grid', gap: 10, flex: '1 1 300px', maxWidth: 420, boxSizing: 'border-box' }}>
        <div style={head}>Purchase orders</div>
        <button type="button" style={btnP} onClick={() => { setMode('new'); setSel(''); setDetail(null); setErr(''); setMsg('') }}><Plus size={16} />New purchase order</button>
        <button type="button" style={btnG} onClick={() => { setMode('suppliers'); setErr('') }}>Suppliers ({activeSuppliers.length})</button>
        {list === null && <small style={{ color: ds.gray }}><Loading list /></small>}
        {list && list.length === 0 && <small style={{ color: ds.gray }}>No orders yet. Make one when you order from a supplier, then receive it when the goods arrive.</small>}
        {(list || []).map((o) => (
          <button key={o.id} type="button" onClick={() => open(o.id)} aria-current={sel === o.id && mode !== 'new' ? 'true' : undefined}
            style={{ textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, background: sel === o.id && mode === 'view' ? '#E4F4F1' : '#fff', borderRadius: 12, padding: 12, display: 'grid', gap: 4, minHeight: 64,
              border: `${sel === o.id && mode === 'view' ? 2 : 1.5}px solid ${sel === o.id && mode === 'view' ? ds.teal : ds.border}` }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><b style={{ color: ds.dark }}>{o.number}</b><Pill s={o.status} /></span>
            <span style={{ color: ds.gray, fontSize: 13.5 }}>{o.supplier_name || 'Supplier'}{o.expected_date && ['ordered', 'part_received'].includes(o.status) ? ` · due ${niceDate(o.expected_date)}` : ''}</span>
          </button>
        ))}
      </div>
      <div style={{ flex: '999 1 560px', minWidth: 0 }}>
        {err && <div role="alert" style={errBox}>{err}</div>}
        {msg && <div role="status" style={{ ...errBox, background: '#EAF7EE', borderColor: '#BFE3CB', color: '#1A7A40' }}>{msg}</div>}
        {mode === 'suppliers' ? <Suppliers suppliers={suppliers} onChanged={loadSuppliers} onClose={() => setMode('view')} />
          : mode === 'new' || mode === 'edit' ? <OrderForm key={mode + (detail?.id || '')} locations={locations} suppliers={activeSuppliers} initial={mode === 'edit' ? detail : null}
            onSaved={(o) => changed(o, mode === 'edit' ? 'Order saved.' : `${o.number} ${o.status === 'draft' ? 'saved as a draft' : 'placed'}.`)} onCancel={() => setMode('view')} onSuppliers={() => setMode('suppliers')} />
            : detail ? <OrderView key={detail.id + detail.status + detail.units_received} order={detail} onChanged={changed} onEdit={() => setMode('edit')} onError={setErr} business={business} canBill={canBill}
                onBill={(o) => { setBillFor(o); setErr(''); setMsg('') }} />
              : <div style={{ ...card, color: ds.gray }}>{sel ? 'Loading…' : 'Pick an order, or make a new one.'}</div>}
      </div>
      {billFor && <BillForm prefill={billFor} isMobile={isMobile} onClose={() => setBillFor(null)}
        onSaved={(x) => { setBillFor(null); setMsg(x.state === 'waiting' ? 'Bill sent for approval. See it in Accounts, under Bills.' : 'Bill saved. See it in Accounts, under Bills.') }} />}
    </div>
  )
}

function OrderView({ order, onChanged, onEdit, onError, business, canBill, onBill }) {
  const open = ['ordered', 'part_received'].includes(order.status)
  const [recv, setRecv] = useState(() => Object.fromEntries(order.items.map((i) => [i.id, String(Math.max(0, i.qty_ordered - i.qty_received))])))
  const [busy, setBusy] = useState('')
  const [ask, setAsk] = useState('')   // 'cancel' | 'close'
  const left = order.units_ordered - order.units_received
  const now = order.items.reduce((s, i) => s + (parseInt(recv[i.id], 10) || 0), 0)
  const over = order.items.find((i) => (parseInt(recv[i.id], 10) || 0) > i.qty_ordered - i.qty_received)
  const run = async (what, fn, text) => {
    setBusy(what); onError('')
    try { onChanged(await fn(), text) } catch (e) { onError(stockError(e, 'Could not do that. Please try again.')) } finally { setBusy('') }
  }
  const receive = () => run('receive', () => receivePurchaseOrder(order.id, { lines: order.items.map((i) => ({ item_id: i.id, quantity: parseInt(recv[i.id], 10) || 0 })).filter((l) => l.quantity > 0) }),
    `Received ${units(now)} unit${now === 1 ? '' : 's'} into ${order.location_name}.`)
  const why = !now ? 'Enter how many arrived for at least one item.' : over ? `${over.title}: more than is still to come.` : ''
  const sub = (i) => (i.variant ? sizeText(i.variant) : '')

  return (
    <div style={{ ...card, display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ fontSize: 22, fontWeight: 700, color: ds.dark }}>{order.number}</div>
          <div style={{ color: ds.gray }}>{order.supplier_name} · deliver to {order.location_name}{order.expected_date ? ` · expected ${niceDate(order.expected_date)}` : ''}</div>
        </div>
        <Pill s={order.status} />
      </div>
      <div style={{ overflowX: 'auto', border: `1.5px solid ${ds.border}`, borderRadius: 12 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
          <thead><tr style={{ background: '#F6F7FA', textAlign: 'left' }}>
            <th style={{ ...head, padding: '10px 16px' }}>Item</th><th style={{ ...head, padding: 10, textAlign: 'center' }}>Ordered</th>
            <th style={{ ...head, padding: 10, textAlign: 'center' }}>Arrived</th><th style={{ ...head, padding: 10, textAlign: 'right' }}>Cost each</th>
            {open && <th style={{ ...head, padding: 10, textAlign: 'center' }}>Receiving now</th>}</tr></thead>
          <tbody>{order.items.map((i) => (
            <tr key={i.id} style={{ borderTop: `1px solid ${ds.border}` }}>
              <td style={{ padding: '12px 16px' }}><b style={{ color: ds.dark }}>{i.title}</b>{sub(i) && <div style={{ color: ds.gray, fontSize: 13 }}>{sub(i)}</div>}</td>
              <td style={{ textAlign: 'center' }}>{units(i.qty_ordered)}</td>
              <td style={{ textAlign: 'center', color: i.qty_received >= i.qty_ordered ? '#1A7A40' : ds.dark }}>{units(i.qty_received)}</td>
              <td style={{ textAlign: 'right', padding: 10 }}>{i.unit_cost != null ? naira(i.unit_cost) : '—'}</td>
              {open && <td style={{ textAlign: 'center', padding: 8 }}>
                {i.qty_ordered - i.qty_received > 0
                  ? <input aria-label={`Arrived: ${i.title} ${sub(i)}`} style={{ ...inp, width: 80, minHeight: 40, textAlign: 'center' }} inputMode="numeric" maxLength={7}
                    value={recv[i.id] ?? ''} onChange={(e) => setRecv((r) => ({ ...r, [i.id]: e.target.value.replace(/\D/g, '') }))} />
                  : <span style={{ color: '#1A7A40', fontSize: 13 }}>Complete</span>}</td>}
            </tr>))}</tbody>
        </table>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, fontWeight: 700, color: ds.dark }}><span>Order total</span><span>{naira(order.total)}</span></div>
      {open && <div style={{ background: '#F6F7FA', borderRadius: 10, padding: '12px 14px', fontSize: 14, color: ds.dark }}>
        {now === left ? `Receiving all ${units(left)} still to come.` : `Receiving ${units(now)} of ${units(left)} still to come. The rest stays on the order as still to come.`}</div>}
      {order.status === 'received' && <div style={{ color: ds.gray, fontSize: 14 }}>{order.closed_short ? `Closed. ${units(order.units_ordered - order.units_received)} never arrived.` : 'Everything arrived and is in stock.'}</div>}
      {ask && (
        <div role="alertdialog" style={{ border: '1.5px solid #F5C2C2', background: '#FFF8F8', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
          <b style={{ color: ds.dark }}>{ask === 'cancel' ? `Cancel ${order.number}?` : `Close ${order.number}?`}</b>
          <span style={{ color: ds.gray, fontSize: 14 }}>{ask === 'cancel' ? 'Nothing has arrived, so no stock changes. This cannot be undone.' : `The ${units(left)} that never arrived will not be expected any more. Stock already received stays. This cannot be undone.`}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={btnG} onClick={() => setAsk('')} disabled={!!busy}>Keep the order</button>
            <button type="button" style={disabled(btnDanger, !!busy)} disabled={!!busy}
              onClick={() => run(ask, () => (ask === 'cancel' ? cancelPurchaseOrder(order.id) : closePurchaseOrder(order.id)), ask === 'cancel' ? 'Order cancelled.' : 'Order closed.')}>
              {ask === 'cancel' ? 'Cancel order' : 'Close order'}</button>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {open && <button type="button" style={disabled(btnP, !!busy || !!why)} disabled={!!busy || !!why} onClick={receive}>{busy === 'receive' ? 'Saving…' : 'Receive delivery'}</button>}
        {order.status === 'draft' && <button type="button" style={disabled(btnP, !!busy)} disabled={!!busy} onClick={() => run('order', () => orderPurchaseOrder(order.id), `${order.number} placed.`)}>{busy === 'order' ? 'Saving…' : 'Mark as ordered'}</button>}
        {order.status === 'draft' && <button type="button" style={btnG} onClick={onEdit}>Edit</button>}
        {order.status === 'part_received' && <button type="button" style={btnG} onClick={() => setAsk('close')}>Close order</button>}
        {['draft', 'ordered'].includes(order.status) && <button type="button" style={{ ...btnG, color: ds.red, borderColor: '#F5C2C2' }} onClick={() => setAsk('cancel')}>Cancel order</button>}
        {open && why && <small style={{ color: ds.gray }}>{why}</small>}
      </div>
      {order.status !== 'cancelled' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderTop: `1px solid ${ds.border}`, paddingTop: 12 }}>
          <span style={{ color: ds.gray, fontSize: 13.5 }}>Send to the supplier:</span>
          <button type="button" style={{ ...btnG, minHeight: 38 }} onClick={() => printOrder(order, business)}><Printer size={15} />Print or save as PDF</button>
          <a href={whatsappLink(order, business)} target="_blank" rel="noopener noreferrer" style={{ ...btnG, minHeight: 38, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}><MessageCircle size={15} />WhatsApp</a>
          {order.supplier_email && <a href={mailLink(order, business)} style={{ ...btnG, minHeight: 38, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Mail size={15} />Email</a>}
          {canBill && order.status !== 'draft' && <button type="button" style={{ ...btnG, minHeight: 38 }} onClick={() => onBill({ po_id: order.id, supplier_id: order.supplier_id,
            amount: order.items.reduce((s2, i) => s2 + (i.unit_cost || 0) * i.qty_received, 0) || order.total })}>Record supplier bill</button>}
        </div>
      )}
    </div>
  )
}

function OrderForm({ locations, suppliers, initial, onSaved, onCancel, onSuppliers }) {
  const act = locations.filter((l) => l.is_active !== false)
  const [supplier, setSupplier] = useState(initial?.supplier_id || suppliers[0]?.id || '')
  const [loc, setLoc] = useState(initial?.location_id || (act.find((l) => l.is_default) || act[0])?.id || '')
  const [due, setDue] = useState(initial?.expected_date ? String(initial.expected_date).slice(0, 10) : '')
  const [note, setNote] = useState(initial?.note || '')
  const [lines, setLines] = useState(() => (initial?.items || []).map((i) => ({ key: key(), product_id: i.product_id, title: i.title, sizes: i.variant ? [i.variant] : [], variant: i.variant, quantity: String(i.qty_ordered), unit_cost: i.unit_cost != null ? String(i.unit_cost) : '' })))
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const setLine = (k, patch) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)))
  const [sugg, setSugg] = useState('')   // PO-2: message after 'Add low-stock items'
  const addLow = async () => {
    if (!loc) return
    setSugg('Looking…')
    try {
      const r = await getReorderSuggestions(loc)
      const found = r?.items || []
      setLines((ls) => {
        const next = [...ls]
        found.forEach((x) => {
          if (next.some((l) => l.product_id === x.product_id && (l.variant || '') === x.variant)) return
          next.push({ key: key(), product_id: x.product_id, title: x.title, sizes: x.variant ? [x.variant] : [], variant: x.variant, quantity: String(x.suggested), unit_cost: x.unit_cost != null ? String(x.unit_cost) : '' })
        })
        return next
      })
      setSugg(found.length ? 'Added what is low here, enough to reach twice the reorder level, less what is already on order. Change any quantity.' : 'Nothing is low at this location, or it is already on order.')
    } catch (e) { setSugg(stockError(e, 'Could not look up what is low.')) }
  }
  const add = (p) => setLines((ls) => [...ls, { key: key(), product_id: p.id, title: p.title, sizes: p.sizes, variant: p.sizes.length === 1 ? p.sizes[0] : '', quantity: '', unit_cost: '' }])
  const costOk = (c) => c === '' || /^\d+(\.\d{1,2})?$/.test(c)
  const dupe = lines.find((l, i) => lines.findIndex((x) => x.product_id === l.product_id && x.variant === l.variant) !== i)
  const why = !supplier ? 'Choose the supplier.' : !loc ? 'Choose where the goods are delivered.' : !lines.length ? 'Add at least one product.'
    : lines.some((l) => l.sizes.length && !l.variant) ? 'Choose the size for every product.'
      : lines.some((l) => !/^\d+$/.test(l.quantity) || Number(l.quantity) < 1) ? 'Enter how many you are ordering for every product.'
        : lines.some((l) => !costOk(l.unit_cost)) ? 'Cost must be a number, like 25000 or 25000.50.' : dupe ? `${dupe.title} is on the order twice. Combine them.` : ''
  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0), 0)
  const save = async (place) => {
    if (why || busy) return
    setBusy(place ? 'place' : 'draft'); setErr('')
    const body = { supplier_id: supplier, location_id: loc, expected_date: due || null, note: note.trim() || null,
      lines: lines.map((l) => ({ product_id: l.product_id, variant: l.variant || null, quantity: Number(l.quantity), ...(l.unit_cost !== '' ? { unit_cost: l.unit_cost } : {}) })) }
    try {
      let o = initial ? await updatePurchaseOrder(initial.id, body) : await createPurchaseOrder({ ...body, place })
      if (initial && place) o = await orderPurchaseOrder(initial.id)
      onSaved(o)
    } catch (e) { setErr(stockError(e, 'Could not save. Please try again.')); setBusy('') }
  }

  if (!suppliers.length) {
    return <div style={{ ...card, display: 'grid', gap: 10, justifyItems: 'start' }}><b style={{ color: ds.dark }}>Add a supplier first</b>
      <span style={{ color: ds.gray }}>An order is made out to a supplier. Add the factory or shop you buy from.</span>
      <button type="button" style={btnP} onClick={onSuppliers}>Add a supplier</button></div>
  }
  return (
    <div style={{ ...card, display: 'grid', gap: 14 }}>
      <b style={{ fontSize: 18, color: ds.dark }}>{initial ? `Edit ${initial.number}` : 'New purchase order'}</b>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <div><label style={lab} htmlFor="po-sup">Supplier</label>
          <select id="po-sup" style={inp} value={supplier} onChange={(e) => setSupplier(e.target.value)}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div><label style={lab} htmlFor="po-loc">Deliver to</label>
          <select id="po-loc" style={inp} value={loc} onChange={(e) => setLoc(e.target.value)}>{act.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
        <div><label style={lab} htmlFor="po-due">Expected on (optional)</label>
          <input id="po-due" type="date" style={inp} value={due} onChange={(e) => setDue(e.target.value)} /></div>
      </div>
      {lines.map((l, i) => (
        <div key={l.key} style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ flex: 1, color: ds.dark }}>{l.title}</b>
            <button type="button" aria-label={`Remove ${l.title}`} style={{ ...btnG, minHeight: 36, padding: '0 10px' }} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={16} /></button></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            {l.sizes.length > 0 && <div><label style={lab} htmlFor={`po-size-${i}`}>Size</label>
              <select id={`po-size-${i}`} style={inp} value={l.variant} onChange={(e) => setLine(l.key, { variant: e.target.value })}>
                <option value="">Choose the size</option>{l.sizes.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>}
            <div><label style={lab} htmlFor={`po-qty-${i}`}>Ordering</label>
              <input id={`po-qty-${i}`} style={inp} inputMode="numeric" maxLength={7} value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value.replace(/\D/g, '') })} /></div>
            <div><label style={lab} htmlFor={`po-cost-${i}`}>Cost each ₦</label>
              <input id={`po-cost-${i}`} style={inp} inputMode="decimal" maxLength={14} value={l.unit_cost} onChange={(e) => setLine(l.key, { unit_cost: e.target.value.replace(/[^\d.]/g, '') })} /></div>
          </div>
        </div>
      ))}
      <ProductSearch onPick={add} autoFocus={!lines.length && !initial} />
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={addLow} disabled={!loc || sugg === 'Looking…'}><Wand2 size={15} />Add low-stock items for {act.find((l) => l.id === loc)?.name || 'this location'}</button>
        {sugg && <small style={{ color: ds.gray, flex: '1 1 260px' }}>{sugg}</small>}
      </div>
      <div><label style={lab} htmlFor="po-note">Note (optional)</label><input id="po-note" style={inp} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, fontWeight: 700, color: ds.dark }}><span>Order total</span><span>{naira(total)}</span></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" style={disabled(btnP, !!why || !!busy)} disabled={!!why || !!busy} onClick={() => save(true)}>{busy === 'place' ? 'Saving…' : 'Save and mark as ordered'}</button>
        <button type="button" style={disabled(btnG, !!why || !!busy)} disabled={!!why || !!busy} onClick={() => save(false)}>{busy === 'draft' ? 'Saving…' : 'Save as draft'}</button>
        <button type="button" style={btnG} onClick={onCancel} disabled={!!busy}>Cancel</button>
        {why && <small style={{ color: ds.gray }}>{why}</small>}
      </div>
    </div>
  )
}

function Suppliers({ suppliers, onChanged, onClose }) {
  const [f, setF] = useState({ name: '', phone: '', email: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async () => {
    if (!f.name.trim() || busy) return
    setBusy(true); setErr('')
    try { await createSupplier({ name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null }); setF({ name: '', phone: '', email: '' }); onChanged() }
    catch (e) { setErr(stockError(e, 'Could not save the supplier.')) } finally { setBusy(false) }
  }
  const toggle = (s) => updateSupplier(s.id, { is_active: !s.is_active }).then(onChanged).catch((e) => setErr(stockError(e)))
  return (
    <div style={{ ...card, display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: 18, color: ds.dark }}>Suppliers</b><button type="button" style={btnG} onClick={onClose}>Back to orders</button></div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' }}>
        <div><label style={lab} htmlFor="sup-name">Name</label><input id="sup-name" style={inp} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label style={lab} htmlFor="sup-phone">Phone (optional)</label><input id="sup-phone" style={inp} maxLength={40} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        <div><label style={lab} htmlFor="sup-email">Email (optional)</label><input id="sup-email" style={inp} maxLength={254} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <button type="button" style={disabled(btnP, !f.name.trim() || busy)} disabled={!f.name.trim() || busy} onClick={add}><Plus size={16} />Add supplier</button>
      </div>
      {suppliers.length === 0 && <small style={{ color: ds.gray }}>No suppliers yet.</small>}
      {suppliers.map((s) => (
        <div key={s.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: `1px solid ${ds.border}`, paddingTop: 10, opacity: s.is_active ? 1 : 0.6 }}>
          <div style={{ flex: 1, minWidth: 180 }}><b style={{ color: ds.dark }}>{s.name}</b><div style={{ color: ds.gray, fontSize: 13.5 }}>{[s.phone, s.email].filter(Boolean).join(' · ') || 'No contact details'}</div></div>
          <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => toggle(s)}>{s.is_active ? 'Turn off' : 'Turn on'}</button>
        </div>
      ))}
    </div>
  )
}
