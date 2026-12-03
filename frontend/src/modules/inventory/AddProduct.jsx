/**
 * frontend/src/modules/inventory/AddProduct.jsx
 * TRACE-1 — Add product: a new product (and its sizes) made right on the Inventory page. It is the same catalogue
 * product the Catalog tab shows, so it can be invoiced, received into stock and sold straight away.
 * Owners and operations managers only (the server checks again).
 */
import { useEffect, useRef, useState } from 'react'
import { ImagePlus, PackagePlus, Plus, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { createCatalogItem, uploadCatalogImage } from '../../services/admin.service'
import StockModal from './StockModal'
import { lab, inp, btnP, btnG, disabled, errBox } from './stockUi'
import WhyDisabled from '../../shared/WhyDisabled'
import CategoryPicker from './CategoryPicker'            // INV-CAT-1
import { assignCategory, setOffer } from '../../services/inventory.service'
import { parseOffer } from './offerText'                // DISCOUNT-1
import { hint } from '../../utils/vertical'

let keySeq = 0
const newSize = () => ({ key: `s${++keySeq}`, title: '', price: '', sku: '', offer: '' })
const money = (v) => /^\d+(\.\d{1,2})?$/.test(String(v).trim())

function cleanSizes(sizes, basePrice) {
  const seen = new Set()
  const out = []
  for (const s of sizes) {
    const title = s.title.trim()
    if (!title) continue
    if (seen.has(title.toLowerCase())) return { error: `"${title}" is listed twice. Each size needs its own name.` }
    seen.add(title.toLowerCase())
    const price = s.price.trim() || String(basePrice || '').trim()
    if (price && !money(price)) return { error: `The price for ${title} must be a number, for example 450000.` }
    const o = parseOffer(s.offer)
    if (!o.ok) return { error: `${title}: ${o.error}` }
    out.push({ title, option1: title, price: price || undefined, sku: s.sku.trim() || undefined, available: true, _offer: o })
  }
  return { variants: out }
}

export default function AddProduct({ onClose, onDone }) {
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')
  const [sizes, setSizes] = useState([newSize()])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [offer1, setOffer1] = useState('')      // DISCOUNT-1: the offer on a one-size product
  const [photo, setPhoto] = useState(null)       // PHOTO-1: an optional picture (jpeg, png or webp, up to 5 MB)
  const [preview, setPreview] = useState('')
  const pick = useRef(null)
  const [cats, setCats] = useState({ categoryId: '', subcategoryId: '' })   // INV-CAT-1: both optional
  useEffect(() => { if (!photo) { setPreview(''); return undefined } const u = URL.createObjectURL(photo); setPreview(u); return () => URL.revokeObjectURL(u) }, [photo])
  const choosePhoto = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) { setErr('Choose a JPEG, PNG or WebP picture.'); return }
    if (f.size > 5 * 1024 * 1024) { setErr('That picture is over 5 MB. Choose a smaller one.'); return }
    setErr(''); setPhoto(f)
  }

  const setSize = (key, patch) => setSizes((l) => l.map((s) => (s.key === key ? { ...s, ...patch } : s)))
  const hasSizes = sizes.some((s) => s.title.trim())
  const reason = !title.trim() ? 'Enter the product name.'
    : price.trim() && !money(price) ? 'The price must be a number, for example 450000.'
    : !hasSizes && !price.trim() ? 'Enter a price, or add the sizes with their prices.' : ''

  const save = async () => {
    setErr('')
    const cleaned = cleanSizes(sizes, price)
    if (cleaned.error) { setErr(cleaned.error); return }
    const offer1o = parseOffer(offer1)
    if (!cleaned.variants.length && !offer1o.ok) { setErr(offer1o.error); return }
    const firstPrice = price.trim() || cleaned.variants.find((v) => v.price)?.price
    setBusy(true)
    try {
      const made = await createCatalogItem({
        title: title.trim(),
        ...(firstPrice ? { price: Number(firstPrice) } : {}),
        ...(cleaned.variants.length ? { variants: cleaned.variants.map((v) => ({ title: v.title, option1: v.option1, price: v.price, sku: v.sku, available: v.available })) } : {}),
      })
      let note = ''
      if (photo && made?.id) {   // the product exists now: a failed picture must not undo it
        try { const f = new FormData(); f.append('file', photo); await uploadCatalogImage(made.id, f) } catch { note = ' The picture could not be saved: add it from the Catalog tab.' }
      }
      if (made?.id) {   // DISCOUNT-1: standing offers; a failed one must not undo the product
        const jobs = cleaned.variants.length ? cleaned.variants.filter((v) => v._offer?.kind).map((v) => [v.title, v._offer]) : (offer1o.kind ? [['', offer1o]] : [])
        try { for (const [variant, o] of jobs) await setOffer(made.id, variant, o.kind, o.value) } catch { note += ' A discount could not be saved: set it from the Offers tab.' }
      }
      if ((cats.categoryId || cats.subcategoryId) && made?.id) {   // optional: a failed one must not undo the product
        try { await assignCategory([made.id], cats.categoryId, cats.subcategoryId) } catch { note += ' The category could not be saved: set it from the Categories tab.' }
      }
      onDone(`${title.trim()} was added. Use Receive stock to add its first units.${note}`)
    } catch (e) {
      const d = e?.response?.data?.detail
      setErr(typeof d === 'string' ? d : 'The product could not be added. Please try again.')
    } finally { setBusy(false) }
  }

  return (
    <StockModal title="Add product" icon={PackagePlus} onClose={onClose} busy={busy} width={620}
      footer={<>
        <button type="button" style={btnG} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" style={disabled(btnP, !!reason || busy)} onClick={() => { if (!reason && !busy) save() }}
          aria-disabled={!!reason || busy}>{busy ? 'Adding…' : 'Add product'}</button>
        <WhyDisabled style={{ textAlign: 'right', flexBasis: '100%' }} reason={reason && !busy ? reason : ''} />
      </>}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ display: 'grid', gap: 14 }}>
        <div>
          <label style={lab} htmlFor="ap-title">Product name</label>
          <input id="ap-title" style={inp} value={title} maxLength={500} autoFocus onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label style={lab} htmlFor="ap-price">Price (₦)</label>
          <input id="ap-price" style={inp} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          <small style={{ color: ds.gray }}>Used for every size that has no price of its own.</small>
        </div>
        {!hasSizes && (
          <div>
            <label style={lab} htmlFor="ap-offer">Discount (optional)</label>
            <input id="ap-offer" style={inp} placeholder="e.g. 10% or 50000" value={offer1} maxLength={14} onChange={(e) => setOffer1(e.target.value)} />
            <small style={{ color: ds.gray }}>The item's standing offer. Reps sell at the discounted price with no approval.</small>
          </div>
        )}
        <CategoryPicker value={cats} onChange={setCats} />
        <div>
          <div style={{ ...lab, marginBottom: 8 }}>Picture (optional)</div>
          <input ref={pick} type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} style={{ display: 'none' }} aria-label="Choose a picture" />
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            {preview && <img src={preview} alt="" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 10, border: `1px solid ${ds.border}` }} />}
            <button type="button" style={btnG} onClick={() => pick.current?.click()}><ImagePlus size={16} />{photo ? 'Change picture' : 'Add a picture'}</button>
            {photo && <button type="button" style={btnG} onClick={() => setPhoto(null)}>Remove</button>}
          </div>
          <small style={{ color: ds.gray }}>Shows on the till tile and on invoices.</small>
        </div>
        <div>
          <div style={{ ...lab, marginBottom: 8 }}>Sizes (leave empty for a product with one size). Discount is optional: type 10% or an amount like 50000.</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {sizes.map((s, i) => (
              <div key={s.key} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <input style={{ ...inp, flex: '2 1 180px', width: 'auto' }} aria-label={`Size ${i + 1} name`} placeholder={hint('e.g. Queen: 5/6 ft.', 'e.g. Large, or 500 ml')} value={s.title} maxLength={100}
                  onChange={(e) => setSize(s.key, { title: e.target.value })} />
                <input style={{ ...inp, flex: '1 1 100px', width: 'auto' }} aria-label={`Size ${i + 1} price`} placeholder="Price" inputMode="decimal" value={s.price}
                  onChange={(e) => setSize(s.key, { price: e.target.value })} />
                <input style={{ ...inp, flex: '1 1 100px', width: 'auto' }} aria-label={`Size ${i + 1} discount`} placeholder="Discount" value={s.offer} maxLength={14}
                  onChange={(e) => setSize(s.key, { offer: e.target.value })} />
                <input style={{ ...inp, flex: '1 1 100px', width: 'auto' }} aria-label={`Size ${i + 1} SKU`} placeholder="SKU (optional)" value={s.sku} maxLength={100}
                  onChange={(e) => setSize(s.key, { sku: e.target.value })} />
                <button type="button" style={{ ...btnG, minHeight: 42, padding: '0 10px' }} aria-label={`Remove size ${i + 1}`}
                  onClick={() => setSizes((l) => (l.length > 1 ? l.filter((x) => x.key !== s.key) : [newSize()]))}><Trash2 size={16} /></button>
              </div>
            ))}
          </div>
          <button type="button" style={{ ...btnG, marginTop: 10 }} onClick={() => setSizes((l) => [...l, newSize()])}><Plus size={16} />Add a size</button>
        </div>
      </div>
    </StockModal>
  )
}
