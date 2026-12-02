/**
 * frontend/src/modules/inventory/SellingPrice.jsx
 * PRICE-1 — owners and operations managers set or change what a product (or one size of it) sells for.
 * It is the catalogue price, so new invoices and sales use it straight away; invoices already issued keep their price.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getCatalogItem, updateCatalogItem } from '../../services/admin.service'
import { apiError } from '../../services/invoices.service'
import { lab, inp, btnG, disabled } from './stockUi'

const money = (v) => /^\d+(\.\d{1,2})?$/.test(String(v).trim())
const sizeName = (v) => String(v?.title ?? v?.option1 ?? '').trim()

export default function SellingPrice({ productId, size, onSaved }) {
  const [item, setItem] = useState(undefined)   // undefined = loading, null = not available
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    getCatalogItem(productId).then((it) => {
      if (!live) return
      setItem(it || null)
      const v = size ? (it?.variants || []).find((x) => sizeName(x) === size) : null
      const cur = size ? v?.price : it?.price
      setPrice(cur != null && cur !== '' ? String(Number(cur)) : '')
    }).catch(() => { if (live) setItem(null) })
    return () => { live = false }
  }, [productId, size])

  const variants = item?.variants || []
  const variant = size ? variants.find((x) => sizeName(x) === size) : null
  if (item === undefined) return null
  if (!item || (size && !variant)) return null   // archived / old size: nothing to price here

  const had = size ? variant?.price : item.price
  const valid = money(price) && Number(price) > 0
  const save = async () => {
    if (!valid || busy) return
    setBusy(true); setErr(''); setMsg('')
    try {
      if (size) {
        const next = variants.map((x) => (sizeName(x) === size ? { ...x, price: String(Number(price)) } : x))
        const low = Math.min(...next.map((x) => Number(x.price)).filter((n) => n > 0))
        await updateCatalogItem(productId, { variants: next, ...(Number.isFinite(low) ? { price: low } : {}) })
      } else {
        await updateCatalogItem(productId, { price: Number(price) })
      }
      setMsg(had ? 'Price changed. New sales use it from now on.' : 'Price added.')
      onSaved?.()
    } catch (e) {
      setErr(apiError(e, 'Could not save the price. Please try again.'))
    } finally { setBusy(false) }
  }

  return (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14, marginBottom: 18 }}>
      <label style={lab} htmlFor="it-price">Selling price{size ? ` for ${size}` : ''} ₦</label>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <input id="it-price" style={{ ...inp, maxWidth: 200, borderColor: !price || valid ? ds.border : ds.red }} inputMode="decimal" maxLength={14}
          placeholder={had ? '' : 'No price yet'} value={price} onChange={(e) => { setPrice(e.target.value.replace(/[^\d.]/g, '')); setMsg('') }} />
        <button type="button" style={disabled(btnG, busy || !valid)} disabled={busy || !valid} onClick={save}>
          {busy ? 'Saving…' : had ? 'Change price' : 'Add price'}</button>
        {msg && <span role="status" style={{ color: ds.green, fontSize: 13.5 }}>{msg}</span>}
      </div>
      {err && <div role="alert" style={{ color: ds.red, fontSize: 13.5, marginTop: 8 }}>{err}</div>}
      <p style={{ color: ds.gray, fontSize: 12.5, margin: '8px 0 0' }}>Invoices already issued keep the price they were made with.</p>
    </div>
  )
}
