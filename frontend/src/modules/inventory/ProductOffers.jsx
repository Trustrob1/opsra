/**
 * frontend/src/modules/inventory/ProductOffers.jsx
 * DISCOUNT-1 — Inventory > Offers (owners and operations managers): the standing discount on each item or size.
 * The till sells at the offer price with no approval. Type 10% or an amount like 50000; clear the box to remove it.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getOffers, setOffer, stockError } from '../../services/inventory.service'
import { card, inp, btnG, naira, errBox } from './stockUi'
import { parseOffer, offerText, offerPrice } from './offerText'

function SizeRow({ productId, size, onSaved, onError }) {
  const [text, setText] = useState(offerText(size.offer))
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const parsed = parseOffer(text)
  const was = offerText(size.offer)
  const dirty = text.trim() !== was
  const price = Number(size.price) || 0
  const shown = parsed.ok && parsed.kind ? offerPrice(price, { kind: parsed.kind, value: parsed.value }) : null

  const save = async () => {
    if (!parsed.ok) { onError(parsed.error); return }
    setBusy(true); setSaved(false); onError('')
    try { await setOffer(productId, size.title, parsed.kind, parsed.value); setSaved(true); onSaved() }
    catch (e) { onError(stockError(e, 'Could not save that discount.')) } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <span style={{ flex: '2 1 140px', color: ds.dark, fontSize: 14 }}>{size.title || 'One size'}</span>
      <span style={{ flex: '1 1 90px', color: ds.gray, fontSize: 14 }}>{price > 0 ? naira(price) : 'No price'}</span>
      <input style={{ ...inp, flex: '1 1 100px', width: 'auto', minHeight: 40 }} aria-label={`Discount for ${size.title || 'this product'}`}
        placeholder="e.g. 10% or 50000" value={text} maxLength={14}
        onChange={(e) => { setText(e.target.value); setSaved(false) }} />
      <span style={{ flex: '1 1 100px', fontSize: 13.5, color: ds.gray }}>
        {parsed.ok === false ? <b style={{ color: '#9B2C2C' }}>Check this</b> : shown !== null && price > 0 ? <>Sells at <b style={{ color: '#1A7F4B' }}>{naira(shown)}</b></> : ''}
      </span>
      <button type="button" style={{ ...btnG, minHeight: 40, padding: '0 14px', opacity: dirty && !busy ? 1 : 0.5 }} disabled={!dirty || busy} onClick={save}>
        {busy ? 'Saving…' : saved && !dirty ? 'Saved' : 'Save'}
      </button>
    </div>
  )
}

export default function ProductOffers() {
  const [items, setItems] = useState(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const load = useCallback((needle) => getOffers(needle)
    .then((r) => { setItems(r?.items || []); setErr('') })
    .catch((e) => { setItems([]); setErr(stockError(e, 'Could not load your products. Please refresh.')) }), [])
  useEffect(() => { const t = setTimeout(() => load(q.trim()), 250); return () => clearTimeout(t) }, [q, load])

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0, color: ds.gray, fontSize: 14 }}>
        A standing discount on an item or size. The till sells at the discounted price with no approval. A rep who wants to give more than this needs a manager to approve it.
      </p>
      <input style={inp} aria-label="Search products" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
      {err && <div role="alert" style={errBox}>{err}</div>}
      {items === null ? <p style={{ color: ds.gray }}><Loading list /></p>
        : items.length === 0 ? <div style={{ ...card, textAlign: 'center', color: ds.gray }}>No products found.</div>
        : items.map((p) => (
          <div key={p.id} style={{ ...card, display: 'grid', gap: 10 }}>
            <b style={{ color: ds.dark }}>{p.title}</b>
            {p.sizes.map((s) => (
              <SizeRow key={`${p.id}|${s.title}`} productId={p.id} size={s} onSaved={() => load(q.trim())} onError={setErr} />
            ))}
          </div>
        ))}
    </div>
  )
}
