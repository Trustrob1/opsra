/**
 * frontend/src/modules/sales/SaleForm.jsx
 * SALE-1 — Make a sale: customer, where the goods come from, products, and what the customer paid. Saving makes the
 * invoice, issues it (holding the stock), records the payment and, if the customer took the goods, marks them
 * delivered. When the business wants payments confirmed, a rep's payment waits for an admin instead.
 * Not enough stock -> the same "take it from another location / ask an admin" dialog as the invoice editor.
 * POS-1 — laid out like a till: product tiles on the left, the sale on the right (phone: tiles, then a Review step).
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CheckCircle2, Clock, Minus, Pause, Plus, Printer, ShoppingCart, Trash2, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import {
  makeSale, finishSale, getStockCheck, issueDoc, requestStock, getInvoiceSettings, apiError, errorCode, errorData,
} from '../../services/invoices.service'
import { naira, METHOD_LABEL, card, lab, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { ContactSearch } from '../invoices/InvoiceEditor'
import RegionSelect from '../invoices/RegionSelect'
import { useRegions, lastRegion } from '../invoices/useRegions'
import { useStock, startLocation, rememberLocation, useStockDetail } from '../invoices/useStock'
import ShortStockDialog from '../invoices/ShortStockDialog'
import { useIsMobile } from '../../hooks/useIsMobile'
import PosGrid from './PosGrid'   // POS-1
import useAuthStore from '../../store/authStore'
import { useParkedSales } from './parkedSales'   // PARK-1
import { printSlip, autoPrint } from '../invoices/printSlip'   // RECEIPT-1
import AutoPrintSwitch from '../invoices/AutoPrintSwitch'   // PRINT-AUTO-1
import PaidInto, { useReceivingAccounts, DatePaid, drawAttention } from '../invoices/PaidInto'   // PAID-INTO-1

const MANUAL = ['bank_transfer', 'cash', 'pos', 'ussd', 'other']
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0 }
const MANAGER_ROLES = ['owner', 'ops_manager', 'admin']   // DISCOUNT-1: these give extra discount freely, everyone else asks
const sizePrice = (size, p) => (size && size.offer_price != null ? size.offer_price : size && size.price != null ? size.price : (p.offer_price ?? p.price ?? ''))   // DISCOUNT-1: the offer is the till's price
const sizeOffer = (size, p) => (size && size.offer_label) || (!size && p.offer_label) || ''
const blank = () => ({ lead_id: null, customer_name: '', customer_phone: '', region: '', location_id: '', items: [], discount: '', delivery_fee: '', disc_mode: 'amount', disc_reason: '', show_disc: false,
  pay: 'paid', amount: '', method: 'bank_transfer', bank_account_id: '', reference: '', paid_at: '', delivered: null,
  how: 'deliver', pickup_id: '' })   // how: goods from another location go 'deliver' (to the customer) or 'pickup'; pickup_id: where, for warehouse goods   // DELIVERY-1b: the rep must choose

export default function SaleForm({ onOpenInvoice, onSaved }) {
  const regions = useRegions()
  const accounts = useReceivingAccounts()   // PAID-INTO-1
  const stock = useStock()
  const [f, setF] = useState(blank)
  const [vat, setVat] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [short, setShort] = useState(null)   // { check, docId }
  const [done, setDone] = useState(null)
  const isMobile = useIsMobile()
  const [view, setView] = useState('items')   // phone only: 'items' | 'cart'
  const [gridIds, setGridIds] = useState([])
  const parked = useParkedSales(useAuthStore((st) => st.user?.id))   // PARK-1
  const [editCust, setEditCust] = useState(false)    // DISCOUNT-1: the customer / where boxes collapse once filled in
  const [editWhere, setEditWhere] = useState(false)
  const [morePay, setMorePay] = useState(false)
  const [tried, setTried] = useState(false)   // DATE-PAID-1
  const isManager = MANAGER_ROLES.includes(useAuthStore((st) => st.user?.roles?.template) || '')   // DISCOUNT-1
  const [showParked, setShowParked] = useState(false)
  const set = (patch) => setF((x) => ({ ...x, ...patch }))

  useEffect(() => {
    getInvoiceSettings().then((s) => setVat(s?.vat_enabled ? Number(s.vat_rate || 0) : 0)).catch(() => setVat(0))
  }, [])
  useEffect(() => { if (regions.length) setF((x) => (x.region ? x : { ...x, region: lastRegion(regions) })) }, [regions])
  useEffect(() => {
    if (stock.locations.length) setF((x) => (x.location_id ? x : { ...x, location_id: startLocation(stock.locations, x.region) }))
  }, [stock.locations])

  const detail = useStockDetail(stock.enabled, f.location_id, [...gridIds, ...f.items.map((l) => l.product_id)])   // POS-3
  const left = useMemo(() => (detail ? Object.fromEntries(Object.entries(detail).map(([pid, v]) =>
    [pid, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.here]))])) : null), [detail])
  const leftFor = (l) => (left ? (left[l.product_id]?.[l.sizes?.length ? l.variant : ''] ?? 0) : null)

  const totals = useMemo(() => {
    const sub = f.items.reduce((s, l) => s + num(l.unit_price) * num(l.quantity), 0)
    const typed = f.disc_mode === 'percent' ? Math.round(sub * Math.min(num(f.discount), 99.99)) / 100 : num(f.discount)
    const net = Math.max(0, sub - typed)
    const tax = Math.round(net * vat) / 100
    const lower = f.items.reduce((a, l) => a + Math.max(0, num(l.base) - num(l.unit_price)) * num(l.quantity), 0)   // prices edited below the offer
    return { sub, tax, total: net + tax, discountAmt: typed, extra: typed + lower }
  }, [f.items, f.discount, f.disc_mode, vat])
  const askFirst = !isManager && totals.extra > 0   // a rep's discount beyond the offer needs a manager

  const addLine = (p, size) => {   // a tap on a tile: one more of the same line, or a new line
    const sizes = p.sizes || []
    const at = f.items.findIndex((l) => l.product_id === p.id && (l.variant || '') === (size?.title || '') && !l.source_id)
    if (at >= 0) { setLine(at, { quantity: num(f.items[at].quantity) + 1 }); return }
    set({ items: [...f.items, { key: `${p.id}-${Date.now()}`, product_id: p.id, description: p.title, sizes, quantity: 1,
      variant: size ? size.title : '', unit_price: sizePrice(size, p), base: sizePrice(size, p), list: size && size.price != null ? size.price : (p.price ?? ''), offer_label: sizeOffer(size, p) }] })
  }
  const addPicks = (p, picks) => setF((x) => {   // POS-2: the size sheet adds several sizes at once
    const items = [...x.items]
    picks.forEach((k) => {
      const title = k.size?.title || ''
      const at = items.findIndex((l) => l.product_id === p.id && (l.variant || '') === title && (l.source_id || '') === (k.source_id || ''))
      if (at >= 0) { items[at] = { ...items[at], quantity: num(items[at].quantity) + k.qty }; return }
      items.push({ key: `${p.id}-${title}-${k.source_id || 'here'}-${Date.now()}`, product_id: p.id, description: p.title, sizes: p.sizes || [], quantity: k.qty,
        variant: title, unit_price: sizePrice(k.size, p), base: sizePrice(k.size, p), list: k.size && k.size.price != null ? k.size.price : (p.price ?? ''), offer_label: sizeOffer(k.size, p),
        ...(k.source_id ? { source_id: k.source_id, source_name: k.source_name, source_kind: k.source_kind || null } : {}) })
    })
    return { ...x, items }
  })
  const inCart = (id) => f.items.filter((l) => l.product_id === id).reduce((s, l) => s + num(l.quantity), 0)
  const setLine = (i, patch) => set({ items: f.items.map((l, n) => (n === i ? { ...l, ...patch } : l)) })
  const pickSize = (i, title) => {
    const size = (f.items[i].sizes || []).find((s) => s.title === title)
    const pr = size ? sizePrice(size, {}) : ''
    setLine(i, { variant: title, ...(size && pr !== '' ? { unit_price: pr, base: pr, list: size.price ?? pr, offer_label: sizeOffer(size, {}) } : {}) })
  }

  const problem = () => {
    if (!f.customer_name.trim()) return "Add the customer's name."
    if (f.customer_phone.replace(/\D/g, '').length < 7) return "Add the customer's phone number."
    if (!f.items.length) return 'Add at least one product.'
    if (f.items.some((l) => l.source_id && num(l.quantity) < 1)) return 'Quantities must be whole numbers.'
    const noSize = f.items.find((l) => l.sizes?.length && !l.variant)
    if (noSize) return `Choose the size for ${noSize.description}.`
    if (f.items.some((l) => num(l.quantity) < 1 || !Number.isInteger(num(l.quantity)))) return 'Quantities must be whole numbers.'
    if (totals.total <= 0) return 'The total must be more than ₦0.'
    if (regions.length && !f.region) return 'Choose the region.'
    if (!f.location_id) return 'Choose where the goods come from.'
    if (f.pay === 'part' && (num(f.amount) <= 0 || num(f.amount) >= totals.total)) return 'Enter what the customer paid, less than the total.'
    if (f.pay !== 'unpaid' && f.method === 'bank_transfer' && accounts.length && !accounts.some((a) => a.id === f.bank_account_id)) return 'Choose the account the money was paid into.'
    if (f.pay !== 'unpaid' && !f.paid_at) return 'Choose the date the money was paid.'
    if (f.pay === 'paid' && f.delivered === null && !hasAway) return 'Choose whether the customer is taking the goods now or they are to be delivered.'
    return ''
  }

  const payment = () => (f.pay === 'unpaid' ? { status: 'unpaid' } : {
    status: f.pay, method: f.method, bank_account_id: f.method === 'bank_transfer' ? f.bank_account_id || null : null, paid_at: f.paid_at || null, reference: f.reference.trim() || null,
    ...(f.pay === 'part' ? { amount: String(num(f.amount)) } : {}),
  })

  const hereName = stock.locations.find((l) => l.id === f.location_id)?.name || 'this location'
  const hasAway = f.items.some((l) => l.source_id)
  const hasWarehouse = f.items.some((l) => l.source_id && l.source_kind === 'warehouse')
  const showrooms = stock.locations.filter((l) => l.kind !== 'warehouse')
  const here = stock.locations.find((l) => l.id === f.location_id)
  const pickupLoc = showrooms.find((l) => l.id === f.pickup_id) || (here && here.kind !== 'warehouse' ? here : showrooms[0]) || null
  // what happens to a line taken from another location, from the sale's one delivery/pickup choice and where the goods are
  const goodsHow = (l) => {
    const wh = l.source_kind === 'warehouse'
    if (f.how === 'pickup') return wh ? `moved to ${pickupLoc?.name || hereName} for the customer to collect` : `customer collects from ${l.source_name}`
    return wh ? `moved out of ${l.source_name} and delivered to the customer` : `delivered from ${l.source_name}`
  }
  const goodsLines = () => f.items.filter((l) => l.source_id).map((l) =>   // POS-2: printed on the invoice and receipt
    `${num(l.quantity)} x ${l.description}${l.variant ? ` - ${l.variant}` : ''} from ${l.source_name}, ${goodsHow(l)}.`)
  const goodsNote = () => goodsLines().map((t) => `Goods: ${t}`).join('\n')
  const delivered = () => (hasAway ? false : f.pay === 'paid' && f.delivered === true)
  const awaySources = (check) => {   // every short line was already given a location in the size sheet
    const out = {}
    for (const l of check.lines.filter((x) => x.short)) {
      const mine = f.items.find((x) => x.source_id && (x.variant || '') === (l.variant || '') && String(l.description || '').toLowerCase().startsWith(String(x.description || '').toLowerCase()))
      if (!mine || !l.others.some((o) => o.location_id === mine.source_id && o.available >= l.needed)) return null
      out[l.item_id] = mine.source_id
    }
    return Object.keys(out).length ? out : null
  }

  const finished = (out) => { autoPrint(out?.receipt?.id); setDone(out); setShort(null); setF(blank()); setView('items'); onSaved?.() }

  const save = async () => {
    const p = problem()
    if (p) {
      setErr(p)
      if (/account the money|date the money/.test(p)) {
        setTried(true)
        drawAttention(p.includes('account') ? 'sale-account' : 'sale-date')
      }
      return
    }
    setTried(false); setBusy(true); setErr('')
    rememberLocation(f.location_id)
    try {
      finished(await makeSale({
        ...(f.lead_id ? { lead_id: f.lead_id } : {}), customer_name: f.customer_name.trim(),
        customer_phone: f.customer_phone.trim(),
        location_id: f.location_id, ...(f.region ? { region: f.region } : {}),
        ...(totals.discountAmt > 0 ? { discount: String(totals.discountAmt) } : {}),
        ...(num(f.delivery_fee) > 0 ? { delivery_fee: String(num(f.delivery_fee)) } : {}),
        ...(askFirst && f.disc_reason.trim() ? { discount_reason: f.disc_reason.trim() } : {}),
        ...(hasAway ? { notes: goodsNote() } : {}),
        items: f.items.map((l) => ({ product_id: l.product_id, quantity: String(num(l.quantity)),
          ...(l.unit_price !== '' ? { unit_price: String(num(l.unit_price)) } : {}), ...(l.variant ? { variant: l.variant } : {}) })),
        payment: payment(), delivered: delivered(),
      }))
    } catch (e) {
      const docId = errorData(e)?.doc_id
      if (errorCode(e) === 'STOCK_SHORT' && docId) {
        try {
          const check = await getStockCheck(docId)
          const auto = check?.short && hasAway ? awaySources(check) : null
          if (auto && check.can_approve) await issueFrom(auto, docId)
          else if (auto) await requestFrom(auto, goodsLines().join(' '), docId)
          else if (check?.short) setShort({ check, docId })
          else setErr(apiError(e))
        } catch { setErr(apiError(e)) }
      } else setErr(apiError(e, 'Could not save the sale. Please try again.'))
    } finally { setBusy(false) }
  }

  const issueFrom = async (sources, docId = short?.docId) => {
    setBusy(true); setErr('')
    try {
      await issueDoc(docId, sources)
      finished(await finishSale(docId, { payment: payment(), delivered: delivered() }))
    } catch (e) { setErr(apiError(e)) } finally { setBusy(false) }
  }
  const requestFrom = async (sources, note, docId = short?.docId) => {
    setBusy(true); setErr('')
    try {
      const d = await requestStock(docId, sources, note || null)
      finished({ invoice: d, receipt: null, pending_payment: null, delivered: false, stock_request: true })
    } catch (e) { setErr(apiError(e)) } finally { setBusy(false) }
  }

  if (done) return <Done out={done} onOpen={() => onOpenInvoice(done.invoice.id)} onAgain={() => setDone(null)} />

  if (stock.ready && !stock.enabled) {
    return (
      <div style={{ ...card, color: ds.gray }}>
        Make a sale takes the goods from your stock. Turn stock on in Inventory &gt; Settings and add your locations first.
        Until then, make an invoice in Invoices.
      </div>
    )
  }

  const radio = (value, label) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', border: `1.5px solid ${f.pay === value ? ds.teal : ds.border}`,
      background: f.pay === value ? ds.mint : '#fff', borderRadius: ds.radius.md, padding: '0 14px', minHeight: 42, color: ds.dark, fontWeight: 600, fontSize: 14 }}>
      <input type="radio" name="sale-pay" checked={f.pay === value} onChange={() => set({ pay: value, ...(value !== 'paid' ? { delivered: null } : {}) })} />
      {label}
    </label>
  )

  const count = f.items.reduce((n, l) => n + num(l.quantity), 0)
  const customer = (
    <section style={{ display: 'grid', gap: 10 }}>
      <b style={{ color: ds.dark }}>Customer</b>
      {f.customer_name.trim() && f.customer_phone.replace(/\D/g, '').length >= 7 && !editCust ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '8px 12px' }}>
          <span style={{ flex: 1, color: ds.dark, fontSize: 14.5 }}><b>{f.customer_name}</b> · {f.customer_phone}</span>
          <button type="button" style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 12.5 }} onClick={() => setEditCust(true)}>Change</button>
        </div>
      ) : (
        <>
          <ContactSearch onPick={(c) => { set({ lead_id: c.id, customer_name: c.full_name || '', customer_phone: c.whatsapp || c.phone || '' }); setEditCust(false) }}
            onNew={(t) => set(/^[\d\s+()-]{5,}$/.test(t) ? { lead_id: null, customer_phone: t } : { lead_id: null, customer_name: t })} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <div><label style={lab} htmlFor="sale-name">Name</label>
              <input id="sale-name" style={inp} maxLength={200} value={f.customer_name} onChange={(e) => set({ customer_name: e.target.value, lead_id: null })} /></div>
            <div><label style={lab} htmlFor="sale-phone">Phone</label>
              <input id="sale-phone" style={inp} maxLength={30} inputMode="tel" value={f.customer_phone} onChange={(e) => set({ customer_phone: e.target.value })} /></div>
          </div>
          {editCust && <button type="button" style={{ ...btnG, minHeight: 32, justifySelf: 'start' }} onClick={() => setEditCust(false)}>Done</button>}
        </>
      )}
      {f.location_id && !editWhere ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: ds.gray, fontSize: 13.5 }}>
          <span style={{ flex: 1 }}>{[f.region, `Selling from ${hereName}`].filter(Boolean).join(' · ')}</span>
          <button type="button" style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 12.5 }} onClick={() => setEditWhere(true)}>Change</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          <RegionSelect id="sale-region" regions={regions} value={f.region} onChange={(v) => set({ region: v })} />
          <div><label style={lab} htmlFor="sale-loc">Goods come from</label>
            <select id="sale-loc" style={inp} value={f.location_id} onChange={(e) => { set({ location_id: e.target.value }); if (e.target.value) setEditWhere(false) }}>
              <option value="">Choose a location</option>
              {stock.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></div>
        </div>
      )}
      {f.lead_id && <small style={{ color: ds.gray }}>Linked to the contact in Opsra. Change the name to type a new customer instead.</small>}
    </section>
  )

  const lines = (
    <section style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><ShoppingCart size={16} color={ds.tealDark} /><b style={{ color: ds.dark }}>Current sale</b></div>
      {f.items.length === 0 && <div style={{ color: ds.gray, fontSize: 14 }}>Nothing yet. Tap a product to add it.</div>}
      {f.items.map((l, i) => {
        const have = l.source_id || (l.sizes?.length && !l.variant) ? null : leftFor(l)
        const over = have !== null && num(l.quantity) > have
        return (
          <div key={l.key} style={{ borderTop: i ? `1px solid ${ds.border}` : 'none', paddingTop: i ? 10 : 0, display: 'grid', gap: 6 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <b style={{ color: ds.dark, flex: 1, fontSize: 14.5 }}>{l.description}{l.variant ? ` · ${l.variant}` : ''}</b>
              <b style={{ color: ds.dark }}>{naira(num(l.unit_price) * num(l.quantity))}</b>
              <button type="button" aria-label={`Remove ${l.description}`} style={{ ...btnG, padding: '0 8px', minHeight: 36, color: ds.red }} onClick={() => set({ items: f.items.filter((_, n) => n !== i) })}><Trash2 size={15} /></button>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {l.sizes?.length > 0 && !l.variant && (
                <select aria-label={`Size of ${l.description}`} style={{ ...inp, width: 'auto', minHeight: 40 }} value={l.variant} onChange={(e) => pickSize(i, e.target.value)}>
                  <option value="">Choose size</option>
                  {l.sizes.map((z) => <option key={z.title} value={z.title}>{z.title}</option>)}
                </select>
              )}
              <button type="button" aria-label="One less" style={{ ...btnG, padding: '0 10px', minHeight: 40 }} onClick={() => setLine(i, { quantity: Math.max(1, num(l.quantity) - 1) })}><Minus size={14} /></button>
              <input aria-label={`Quantity of ${l.description}`} style={{ ...inp, width: 56, minHeight: 40, textAlign: 'center' }} inputMode="numeric" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
              <button type="button" aria-label="One more" style={{ ...btnG, padding: '0 10px', minHeight: 40 }} onClick={() => setLine(i, { quantity: num(l.quantity) + 1 })}><Plus size={14} /></button>
              <span style={{ color: ds.gray }}>×</span>
              {l.edit
                ? <input aria-label={`Price of ${l.description}`} style={{ ...inp, width: 110, minHeight: 40 }} inputMode="decimal" placeholder="Price" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} />
                : <b style={{ color: ds.dark }}>{naira(num(l.unit_price))}</b>}
              {!l.edit && num(l.list) > num(l.unit_price) && num(l.unit_price) === num(l.base) && <s style={{ color: ds.gray, fontSize: 13 }}>{naira(num(l.list))}</s>}
              {!l.edit && l.offer_label && num(l.unit_price) === num(l.base) && <span style={{ background: '#E6F6EC', color: '#1A7F4B', borderRadius: 999, padding: '2px 8px', fontSize: 12, fontWeight: 600 }}>Offer {l.offer_label}</span>}
              <button type="button" style={{ ...btnG, minHeight: 32, padding: '0 8px', fontSize: 12.5, border: 'none' }} onClick={() => setLine(i, { edit: !l.edit })}>{l.edit ? 'Done' : 'Edit price'}</button>
            </div>
            {l.source_id && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <small style={{ color: '#9A4A00' }}>From {l.source_name} · {f.how === 'pickup' ? `Pickup${l.source_kind === 'warehouse' ? ` at ${pickupLoc?.name || hereName}` : ''}` : 'Delivery'}</small>
              </div>
            )}
            {have !== null && !over && <small style={{ color: ds.gray }}>{have} left here</small>}
            {over && <ShortLine have={have} need={num(l.quantity)} info={detail?.[l.product_id]?.[l.sizes?.length ? l.variant : '']} hereName={hereName}
              onTake={(src) => setLine(i, src)} />}
          </div>
        )
      })}
      <div style={{ display: 'grid', gap: 4, justifyItems: 'end', fontSize: 14, color: ds.gray, borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
        {!f.show_disc && totals.discountAmt === 0 ? (
          <button type="button" style={{ ...btnG, minHeight: 36, border: 'none', color: ds.tealDark }} onClick={() => set({ show_disc: true })}>+ Add discount</button>
        ) : (
          <div style={{ display: 'grid', gap: 8, justifyItems: 'end', width: '100%' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <label htmlFor="sale-disc">Discount</label>
              {['amount', 'percent'].map((m) => (
                <button key={m} type="button" aria-pressed={f.disc_mode === m} style={{ ...btnG, minHeight: 36, padding: '0 10px', ...(f.disc_mode === m ? { background: ds.tealDark, color: '#fff' } : {}) }}
                  onClick={() => set({ disc_mode: m, discount: '' })}>{m === 'amount' ? '₦' : '%'}</button>
              ))}
              <input id="sale-disc" style={{ ...inp, width: 110, minHeight: 40 }} inputMode="decimal" value={f.discount} onChange={(e) => set({ discount: e.target.value })} />
            </div>
            {f.disc_mode === 'percent' && (
              <div style={{ display: 'flex', gap: 6 }}>
                {[5, 10, 15].map((n) => <button key={n} type="button" style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 13 }} onClick={() => set({ discount: String(n) })}>{n}%</button>)}
              </div>
            )}
            {askFirst && (
              <input aria-label="Reason for the extra discount" style={{ ...inp, minHeight: 40 }} maxLength={200} placeholder="Reason (the manager sees this)" value={f.disc_reason} onChange={(e) => set({ disc_reason: e.target.value })} />
            )}
            <button type="button" style={{ ...btnG, minHeight: 32, border: 'none', fontSize: 12.5 }} onClick={() => set({ discount: '', disc_reason: '', show_disc: false })}>Remove discount</button>
          </div>
        )}
        {askFirst && <small style={{ color: '#9A4A00', textAlign: 'right' }}>Extra discount of {naira(totals.extra)} needs a manager to approve. The customer pays after they do.</small>}
        {totals.tax > 0 && <span>VAT {naira(totals.tax)}</span>}
        <b style={{ fontSize: 22, color: ds.dark }}>Total {naira(totals.total)}</b>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <label htmlFor="sale-delivery">Delivery fee (₦, optional)</label>
          <input id="sale-delivery" style={{ ...inp, width: 130, minHeight: 40, textAlign: 'right' }} inputMode="decimal" placeholder="0" value={f.delivery_fee} onChange={(e) => set({ delivery_fee: e.target.value })} />
        </div>
        {num(f.delivery_fee) > 0 && <small>Paid separately to the delivery person. Not part of the total.</small>}
      </div>
    </section>
  )

  const payBox = (
    <section style={{ display: 'grid', gap: 12 }}>
      <b style={{ color: ds.dark }}>Payment</b>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="radiogroup" aria-label="Did the customer pay?">
        {radio('paid', 'Paid in full')}{radio('part', 'Part paid')}{radio('unpaid', 'Not paid yet')}
      </div>
      {f.pay !== 'unpaid' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          {f.pay === 'part' && <div><label style={lab} htmlFor="sale-amt">Amount paid (₦)</label>
            <input id="sale-amt" style={inp} inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
            <small style={{ color: ds.gray }}>Balance after: {naira(Math.max(0, totals.total - num(f.amount)))}</small></div>}
          <div><label style={lab} htmlFor="sale-method">How they paid</label>
            <select id="sale-method" style={inp} value={f.method} onChange={(e) => set({ method: e.target.value })}>
              {MANUAL.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
            </select></div>
          <PaidInto id="sale-account" accounts={accounts} method={f.method} value={f.bank_account_id} tried={tried} onChange={(v) => set({ bank_account_id: v })} />
          <DatePaid id="sale-date" value={f.paid_at} tried={tried} onChange={(v) => set({ paid_at: v })} />
          {!morePay && <button type="button" style={{ ...btnG, minHeight: 36, border: 'none', color: ds.tealDark, alignSelf: 'end' }} onClick={() => setMorePay(true)}>Add reference</button>}
          {morePay && (<>
          <div><label style={lab} htmlFor="sale-ref">Reference (optional)</label>
            <input id="sale-ref" style={inp} maxLength={200} placeholder="e.g. transfer reference" value={f.reference} onChange={(e) => set({ reference: e.target.value })} /></div>
          </>)}
        </div>
      )}
      {hasAway && (
        <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          <legend style={{ ...lab, marginBottom: 8 }}>How does the customer get it?</legend>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {[['deliver', 'Delivered to the customer', hasWarehouse ? 'Warehouse goods go straight to the customer once approved' : 'Sent from the location that has it'],
              ['pickup', 'Customer picks up', hasWarehouse ? 'Warehouse goods are moved to a showroom to collect' : 'Collected from the location that has it']].map(([v, t, sub]) => (
              <label key={v} style={{ flex: '1 1 200px', display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', color: ds.dark,
                border: `1.5px solid ${f.how === v ? ds.teal : ds.border}`, background: f.how === v ? ds.mint : '#fff', borderRadius: ds.radius.md, padding: '10px 14px' }}>
                <input type="radio" name="sale-how" checked={f.how === v} onChange={() => set({ how: v })} style={{ marginTop: 3 }} />
                <span><b style={{ fontSize: 14 }}>{t}</b><br /><span style={{ fontSize: 13, color: ds.gray }}>{sub}</span></span>
              </label>
            ))}
          </div>
          <div style={{ padding: '10px 12px', borderRadius: 10, background: '#FFF8EF', border: '1px solid #F2D9B5', fontSize: 13, color: ds.dark }}>Goods from another location are held for this customer. A manager approves them.</div>
          {f.how === 'pickup' && hasWarehouse && showrooms.length > 1 && (
            <div><label style={lab} htmlFor="sale-pickup">Warehouse goods are moved to</label>
              <select id="sale-pickup" style={inp} value={pickupLoc?.id || ''} onChange={(e) => set({ pickup_id: e.target.value })}>
                {showrooms.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select></div>
          )}
        </fieldset>
      )}
      {f.pay === 'paid' && !hasAway && (
        <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          <legend style={{ ...lab, marginBottom: 8 }}>The goods</legend>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {[[true, 'Taken now', 'Customer is taking the goods away now (no delivery needed)'],
              [false, 'To be delivered', 'We deliver later. It goes to Deliveries to be scheduled']].map(([v, t, sub]) => (
              <label key={t} style={{ flex: '1 1 200px', display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', color: ds.dark,
                border: `1.5px solid ${f.delivered === v ? ds.teal : ds.border}`, background: f.delivered === v ? ds.mint : '#fff',
                borderRadius: ds.radius.md, padding: '10px 14px' }}>
                <input type="radio" name="sale-goods" checked={f.delivered === v} onChange={() => set({ delivered: v })} style={{ marginTop: 3 }} />
                <span><b style={{ fontSize: 14 }}>{t}</b><br /><span style={{ fontSize: 13, color: ds.gray }}>{sub}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </section>
  )

  // PARK-1: set this sale aside, serve someone else, come back to it. Resuming while a sale is open parks that one (a swap, nothing is lost).
  const parkNow = () => {
    if (!f.items.length) return
    if (!parked.park(f, totals.total)) { setErr(parked.full ? 'You have 10 parked sales. Resume or delete one first.' : 'This browser would not keep the parked sale.'); return }
    setF(blank()); setErr(''); setView('items')
  }
  const resume = (id) => {
    const keep = f.items.length ? f : null
    const form = parked.take(id)
    if (!form) return
    if (keep) parked.park(keep, totals.total)
    setF({ ...blank(), ...form, paid_at: '' }); setTried(false); setShowParked(false); setErr('')
  }
  const sum = (form) => form.items.reduce((n, l) => n + num(l.quantity), 0)
  const parkBar = (parked.list.length > 0 || f.items.length > 0) && (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {f.items.length > 0 && <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={parkNow}><Pause size={15} />Park this sale</button>}
        {parked.list.length > 0 && <button type="button" aria-expanded={showParked} style={{ ...btnG, minHeight: 40 }} onClick={() => setShowParked((v) => !v)}>Parked sales ({parked.list.length})</button>}
      </div>
      {showParked && parked.list.length > 0 && (
        <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, overflow: 'hidden' }}>
          {parked.list.map((p) => (
            <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px', borderTop: `1px solid ${ds.border}`, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                <b style={{ color: ds.dark }}>{p.form.customer_name?.trim() || 'No name yet'}</b>
                <div style={{ color: ds.gray, fontSize: 12.5 }}>{sum(p.form)} item{sum(p.form) === 1 ? '' : 's'} · {naira(p.total)} · {new Date(p.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</div>
              </div>
              <button type="button" style={{ ...btnP, minHeight: 36, padding: '0 14px' }} onClick={() => resume(p.id)}>Resume</button>
              <button type="button" aria-label={`Delete the parked sale for ${p.form.customer_name?.trim() || 'no name'}`} style={{ ...btnG, minHeight: 36, padding: '0 10px', color: ds.red }} onClick={() => parked.drop(p.id)}><Trash2 size={15} /></button>
            </div>
          ))}
          <div style={{ padding: '8px 12px', color: ds.gray, fontSize: 12.5, background: '#F9FAFC' }}>Parked sales stay on this device and do not hold the stock. It is checked again when you charge.</div>
        </div>
      )}
    </div>
  )

  const cart = (
    <div style={{ ...card, display: 'grid', gap: 16, ...(isMobile ? {} : { position: 'sticky', top: 8, maxHeight: 'calc(100vh - 24px)', overflowY: 'auto' }) }}>
      {isMobile && <button type="button" style={{ ...btnG, justifySelf: 'start' }} onClick={() => setView('items')}><ArrowLeft size={16} />Add more items</button>}
      {parkBar}
      {lines}{customer}{payBox}
      {err && <div role="alert" style={{ color: ds.red, fontSize: 14 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button type="button" style={btnG} disabled={busy} onClick={() => { setF(blank()); setErr('') }}><X size={16} />Clear</button>
        <button type="button" style={disabled({ ...btnP, minHeight: 52, fontSize: 16, flex: '1 1 200px' }, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : askFirst ? `Send for approval · ${naira(totals.total)}` : `Charge ${naira(totals.total)}`}</button>
      </div>
    </div>
  )

  const grid = <PosGrid detail={detail} onAdd={addLine} onAddPicks={addPicks} here={stock.locations.find((l) => l.id === f.location_id)} locations={stock.locations} onProducts={setGridIds} left={left} inCart={inCart} compact={isMobile} />
  const dialog = short && <ShortStockDialog check={short.check} busy={busy} error={err} onIssue={issueFrom} onRequest={requestFrom}
    onClose={() => { setShort(null); setErr('') }} />

  if (isMobile) {
    return (
      <div style={{ display: 'grid', gap: 12, paddingBottom: view === 'items' ? 80 : 0 }}>
        {view === 'items' ? <>{parkBar}{grid}</> : cart}
        {view === 'items' && (
          <div style={{ position: 'fixed', left: 0, right: 0, bottom: 'calc(66px + env(safe-area-inset-bottom))', zIndex: 30, background: '#fff', borderTop: `1px solid ${ds.border}`, boxShadow: '0 -4px 12px rgba(20,24,31,0.08)', padding: '10px 14px' }}>   {/* sits above the app's bottom tab bar, which would otherwise cover it */}
            <button type="button" style={disabled({ ...btnP, width: '100%', minHeight: 54, fontSize: 16 }, !count)} disabled={!count} onClick={() => setView('cart')}>
              {count ? `Review sale · ${count} item${count === 1 ? '' : 's'} · ${naira(totals.total)}` : 'Tap a product to start'}</button>
          </div>
        )}
        {dialog}
      </div>
    )
  }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.5fr) minmax(340px, 1fr)', gap: 16, alignItems: 'start' }}>
      <div style={card}>{grid}</div>
      {cart}
      {dialog}
    </div>
  )
}


/** POS-3: this line wants more than is here. Say where else it exists, and let the rep take it from there. */
function ShortLine({ have, need, info, hereName, onTake }) {
  const others = info?.others || []
  const enough = others.filter((o) => o.available >= need)
  const [pick, setPick] = useState('')
  const best = enough.find((o) => o.kind !== 'warehouse') || enough[0]   // a showroom first, the warehouse last
  const chosen = enough.find((o) => o.location_id === (pick || best?.location_id))
  const lead = `${have <= 0 ? 'None' : `Only ${have}`} left at ${hereName}.`
  if (!info) return <small style={{ color: ds.red }}>{lead}</small>
  if (!others.length) return <small style={{ color: ds.red }}>{lead} It is not in stock at any other location.</small>
  return (
    <div style={{ display: 'grid', gap: 6, background: '#FFF8EF', border: '1px solid #F2D9B5', borderRadius: 10, padding: 10 }}>
      <small style={{ color: ds.red, fontWeight: 600 }}>{lead}</small>
      <small style={{ color: ds.dark }}>In stock at: {others.map((o) => `${o.name} (${o.available})`).join(', ')}</small>
      {enough.length === 0 ? (
        <small style={{ color: ds.gray }}>No other location has {need}. Lower the quantity to {others[0].available} or less to take it from {others[0].name}.</small>
      ) : (
        <>
          <select aria-label="Take it from" style={{ ...inp, minHeight: 40 }} value={chosen?.location_id || ''} onChange={(e) => setPick(e.target.value)}>
            {enough.map((o) => <option key={o.location_id} value={o.location_id}>{o.name} ({o.available} left)</option>)}
          </select>
          <button type="button" style={{ ...btnP, minHeight: 40 }} onClick={() => onTake({ source_id: chosen.location_id, source_name: chosen.name, source_kind: chosen.kind })}>
            Take {need} from {chosen?.name}</button>
          <small style={{ color: ds.gray }}>A manager approves taking goods from another location.</small>
        </>
      )}
    </div>
  )
}

function Done({ out, onOpen, onAgain }) {
  const d = out.invoice || {}
  const [printing, setPrinting] = useState(false)
  const [printErr, setPrintErr] = useState('')
  const print = async () => {
    setPrinting(true); setPrintErr('')
    try { await printSlip(out.receipt.id) } catch (e) { setPrintErr(apiError(e, 'Could not make the receipt slip.')) } finally { setPrinting(false) }
  }
  const lines = []
  if (out.discount_request) lines.push(`Sent to a manager to approve the extra discount on ${d.number || 'this sale'} (${naira(d.total)}). The goods are held. Once they approve, open the invoice from My sales to record the payment.`)
  else if (out.stock_request) lines.push('Sent to an admin to approve taking the goods from another location. They are held for this customer. Once approved, open the invoice from My sales to record the payment.')
  else {
    lines.push(`Invoice ${d.number || ''} made for ${d.customer_name || 'the customer'} (${naira(d.total)}).`)
    if (out.receipt) lines.push(`Receipt ${out.receipt.number} made for ${naira(out.receipt.amount)}.`)
    if (out.pending_payment) lines.push(`The payment of ${naira(out.pending_payment.amount)} is waiting for an admin to confirm it. The receipt is made once they approve.`)
    if (out.delivered) lines.push('The goods are marked delivered.')
    else if (out.pending_payment?.deliver) lines.push('The goods are marked delivered when the payment is approved.')
  }
  const waiting = out.stock_request || out.discount_request || out.pending_payment
  return (
    <div style={{ ...card, display: 'grid', gap: 12, justifyItems: 'start' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        {waiting ? <Clock size={22} color="#C05A00" /> : <CheckCircle2 size={22} color={ds.green} />}
        <b style={{ fontSize: 17, color: ds.dark }}>{out.discount_request ? 'Sale saved, waiting for a manager' : waiting ? 'Sale saved, waiting for an admin' : 'Sale recorded'}</b>
      </div>
      {lines.map((t) => <div key={t} style={{ color: ds.dark, fontSize: 14.5 }}>{t}</div>)}
      {out.receipt?.id && <AutoPrintSwitch />}
      {!out.stock_request && <small style={{ color: ds.gray }}>Open the invoice to send it{out.receipt ? ' and the receipt' : ''} to the customer.</small>}
      {printErr && <div role="alert" style={{ color: ds.red, fontSize: 14 }}>{printErr}</div>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {out.receipt?.id && <button type="button" style={disabled(btnP, printing)} disabled={printing} onClick={print}><Printer size={16} />{printing ? 'Preparing…' : 'Print receipt'}</button>}
        <button type="button" style={btnG} onClick={onOpen}>Open invoice</button>
        <button type="button" style={btnP} onClick={onAgain}><Plus size={16} />Make another sale</button>
      </div>
    </div>
  )
}
