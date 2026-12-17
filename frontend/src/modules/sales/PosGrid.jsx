/**
 * frontend/src/modules/sales/PosGrid.jsx
 * POS-1 — the till's product grid: search, big tiles with price and what is left here, tap to add. A product that comes
 * in sizes opens the size sheet (POS-2). Pressing Enter with one match adds it (a barcode scanner types and presses Enter).
 */
import Loading from '../../components/Loading'
import { useEffect, useRef, useState } from 'react'
import { Camera, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { pickProducts, pickProductCategories } from '../../services/invoices.service'
import { lookupCode } from '../../services/inventory.service'
import { naira, inp } from '../invoices/invoiceUi'
import SizeSheet from './SizeSheet'   // POS-2
import CameraScanner from '../../shared/CameraScanner'   // SCAN-1
import { cameraScanSupported } from '../../shared/cameraSupport'

const useDebounced = (value, ms = 250) => {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}
// PHOTO-2: the whole picture (catalogue photos are wide shots on white), and the first letter when the picture will not load
function TileImg({ p, h }) {
  const [bad, setBad] = useState(false)
  const letter = (p.title || '?').trim().charAt(0).toUpperCase()
  return (
    <div style={{ height: h, borderRadius: 8, background: p.image_url && !bad ? '#F4F6F8' : ds.mint, display: 'grid', placeItems: 'center', overflow: 'hidden', color: ds.tealDark, fontWeight: 700, fontSize: 20 }}>
      {p.image_url && !bad
        ? <img src={p.image_url} alt="" loading="lazy" onError={() => setBad(true)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        : letter}
    </div>
  )
}
const priceText = (p) => {
  const prices = (p.sizes || []).map((s) => Number(s.offer_price ?? s.price ?? p.offer_price ?? p.price)).filter((n) => n > 0)   // DISCOUNT-1: the offer is the price
  if (prices.length > 1 && Math.min(...prices) !== Math.max(...prices)) return `from ${naira(Math.min(...prices))}`
  const one = prices[0] ?? Number(p.offer_price ?? p.price)
  return one > 0 ? naira(one) : 'No price'
}

export default function PosGrid({ onAdd, onAddPicks, onProducts, left, detail, inCart, compact, here, locations }) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [open, setOpen] = useState(null)   // POS-2: the product whose size sheet is open
  const [miss, setMiss] = useState('')
  const [cam, setCam] = useState(false)   // SCAN-1: the camera scanner is open
  const [cats, setCats] = useState([])    // CATEGORY-1: the business's categories (chips above the tiles)
  const [cat, setCat] = useState('')      // the chosen category ('' = all)
  const [sub, setSub] = useState('')      // INV-CAT-1: the chosen sub-category ('' = whole category)
  const dq = useDebounced(q)
  const box = useRef(null)
  useEffect(() => {
    let live = true
    pickProducts(dq.trim(), 60, cat, sub).then((r) => { if (live) { setRows(r || []); onProducts?.((r || []).map((p) => p.id)) } })
      .catch(() => { if (live) setRows([]) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq, cat, sub])
  useEffect(() => { pickProductCategories().then((r) => setCats((Array.isArray(r) ? r : []).map((c) => (typeof c === 'string' ? { name: c, children: [] } : c)))).catch(() => setCats([])) }, [])

  const stockOf = (p) => {
    if (!left) return null
    const m = left[p.id] || {}
    return p.sizes?.length ? p.sizes.reduce((s, z) => s + (m[z.title] ?? 0), 0) : (m[''] ?? 0)
  }
  // POS-3: what the tile says about stock: here, low (the admin's reorder level), or where else it can come from
  const stockNote = (p) => {
    if (!left) return null
    const n = stockOf(p)
    const keys = p.sizes?.length ? p.sizes.map((z) => z.title) : ['']
    const away = {}
    let low = false
    keys.forEach((k) => {
      const x = detail?.[p.id]?.[k]
      if (!x) return
      if (x.here > 0 && x.here <= x.reorder) low = true
      ;(x.others || []).forEach((o) => { away[o.name] = (away[o.name] || 0) + o.available })
    })
    const list = Object.entries(away).sort((a, b) => b[1] - a[1])
    if (n <= 0) {
      return list.length
        ? { text: 'Out of stock here', color: ds.red, sub: `Available at ${list.slice(0, 2).map(([name, c]) => `${name} (${c})`).join(', ')}${list.length > 2 ? ` +${list.length - 2} more` : ''}`, subColor: ds.tealDark }
        : { text: 'Out of stock everywhere', color: ds.red }
    }
    if (low) return { text: p.sizes?.length ? `${n} left here · some sizes low` : `Low · ${n} left here`, color: '#9A4A00' }
    return { text: `${n} left here`, color: ds.gray }
  }
  const tap = (p) => { if (p.sizes?.length > 1) setOpen(p); else onAdd(p, p.sizes?.[0] || null) }
  const fromCamera = async (code) => {   // SCAN-1: same as typing a scanned code and pressing Enter
    const r = await lookupCode(code)
    if (!r?.product) return `Nothing found for "${code}".`
    const size = r.variant ? (r.product.sizes || []).find((z) => z.title === r.variant) || null : null
    if (!size && r.product.sizes?.length > 1) { setCam(false); setOpen(r.product); return '' }   // no size on the barcode: choose it
    onAdd(r.product, size || r.product.sizes?.[0] || null)
    return `Added ${r.product.title}${size ? ` · ${size.title}` : ''}`
  }
  const onKey = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const code = q.trim()
    if (!code) return
    if (rows?.length === 1) { tap(rows[0]); setQ(''); return }
    // not a name: try it as a scanned barcode or SKU
    lookupCode(code).then((r) => {
      if (!r?.product) { setMiss(`Nothing found for "${code}".`); return }
      const size = r.variant ? (r.product.sizes || []).find((z) => z.title === r.variant) || null : null
      onAdd(r.product, size); setQ(''); setMiss('')
    }).catch(() => setMiss('Could not look that up. Try again.'))
  }

  return (
    <div style={{ display: 'grid', gap: 12 }} ref={box}>
      <div style={{ position: 'relative' }}>
        <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 12, top: 14 }} />
        <input style={{ ...inp, paddingLeft: 34, ...(cameraScanSupported() ? { paddingRight: 52 } : {}) }} autoFocus={!compact} placeholder="Search or scan a product" aria-label="Search or scan a product"
          value={q} maxLength={100} onChange={(e) => { setQ(e.target.value); setMiss('') }} onKeyDown={onKey} />
        {cameraScanSupported() && (
          <button type="button" aria-label="Scan with the camera" onClick={() => setCam(true)}
            style={{ position: 'absolute', right: 4, top: 4, width: 44, height: 44, borderRadius: 10, border: 'none', background: ds.mint, color: ds.tealDark, display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
            <Camera size={20} /></button>
        )}
      </div>
      {cam && <CameraScanner title="Scan to add to the sale" onCode={fromCamera} onClose={() => setCam(false)} />}
      {miss && <div role="status" style={{ color: ds.red, fontSize: 13.5 }}>{miss}</div>}
      {cats.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          <div role="group" aria-label="Product categories" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
            {['', ...cats.map((c) => c.name)].map((c) => (
              <button key={c || 'all'} type="button" aria-pressed={cat === c} onClick={() => { setCat(c); setSub('') }}
                style={{ padding: '0 14px', minHeight: 36, borderRadius: 999, border: `1.5px solid ${cat === c ? ds.teal : ds.border}`, background: cat === c ? ds.mint : '#fff', color: ds.dark, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm }}>{c || 'All'}</button>
            ))}
          </div>
          {(cats.find((c) => c.name === cat)?.children || []).length > 0 && (
            <div role="group" aria-label="Sub-categories" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
              {['', ...cats.find((c) => c.name === cat).children].map((k) => (
                <button key={k || 'whole'} type="button" aria-pressed={sub === k} onClick={() => setSub(k)}
                  style={{ padding: '0 12px', minHeight: 32, borderRadius: 999, border: `1.5px solid ${sub === k ? ds.teal : ds.border}`, background: sub === k ? ds.mint : '#fff', color: ds.dark, fontWeight: 500, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm }}>{k || `All ${cat}`}</button>
              ))}
            </div>
          )}
        </div>
      )}
      {rows === null && <div style={{ color: ds.gray }}><Loading list /></div>}
      {rows && rows.length === 0 && <div style={{ color: ds.gray }}>{cat ? `No ${sub || cat} found.` : 'No products found. Add products in Inventory.'}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${compact ? 150 : 170}px, 1fr))`, gap: 10 }}>
        {(rows || []).map((p) => {
          const note = stockNote(p)
          const qty = inCart(p.id)
          return (
            <div key={p.id} style={{ display: 'grid' }}>
              <button type="button" onClick={() => tap(p)} aria-label={`Add ${p.title}`}
                style={{ position: 'relative', textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, background: '#fff', borderRadius: ds.radius.lg, padding: 10,
                  border: `1.5px solid ${qty ? ds.teal : ds.border}`, display: 'grid', gap: 6, minHeight: 104, alignContent: 'start' }}>
                {qty > 0 && <span style={{ position: 'absolute', top: 6, right: 6, background: ds.teal, color: '#fff', borderRadius: 999, minWidth: 22, height: 22, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700 }}>{qty}</span>}
                <TileImg p={p} h={compact ? 84 : 104} />
                <b style={{ color: ds.dark, fontSize: 14, lineHeight: 1.25 }}>{p.title}</b>
                <span style={{ color: ds.dark, fontSize: 13.5 }}>{priceText(p)}</span>
                {note && <small style={{ color: note.color, fontWeight: note.color === ds.gray ? 400 : 600 }}>{note.text}</small>}
                {note?.sub && <small style={{ color: note.subColor, lineHeight: 1.3 }}>{note.sub}</small>}
              </button>
            </div>
          )
        })}
      </div>
      {open && <SizeSheet product={open} here={here} locations={locations || []} left={left} detail={detail}
        onAdd={(picks) => { onAddPicks(open, picks); setOpen(null) }} onClose={() => setOpen(null)} />}
    </div>
  )
}
