/**
 * frontend/src/modules/sales/SizeSheet.jsx
 * POS-2 — "Choose sizes": every size of a product on its own row with a − / + stepper, so several sizes go into the sale
 * at once. A size with none left at this location offers "Other locations": pick the location that has it, how many, and
 * how the customer gets it (collects there, it is moved here first, or delivered from there). Those lines are saved
 * with the sale and a manager approves them (the same approval as before).
 */
import { useEffect, useMemo, useState } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getAvailability } from '../../services/inventory.service'
import { naira, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { useIsMobile } from '../../hooks/useIsMobile'

const FULFIL = [
  ['collect', 'Customer collects there'],
  ['transfer', 'Move it here first'],
  ['deliver', 'Deliver from there'],
]
const stepBtn = { width: 40, height: 40, borderRadius: 10, border: `1.5px solid ${ds.border}`, background: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center', color: ds.dark }
const price = (p, z) => Number(z.price ?? p.price) || 0

export default function SizeSheet({ product, here, locations, left, detail, onAdd, onClose }) {
  const isMobile = useIsMobile()
  const sizes = product.sizes || []
  const mine = left?.[product.id] || null                       // { size: n } at this location
  const reorder = detail?.[product.id] || {}                    // { size: { here, reorder } }: the admin's reorder level (POS-3)
  const isLow = (size, n) => n <= (reorder[size]?.reorder ?? 2) // no reorder level known: the old 'two or fewer'
  const others = useMemo(() => locations.filter((l) => l.id !== here?.id), [locations, here])
  const [qty, setQty] = useState({})                            // { size: n } from this location
  const [away, setAway] = useState({})                          // { size: { loc, qty, fulfil } } from another location
  const [openRow, setOpenRow] = useState('')
  const [elsewhere, setElsewhere] = useState(null)              // { locId: { size: n } } once loaded

  useEffect(() => {
    let live = true
    Promise.all(others.map((l) => getAvailability(l.id, [product.id]).then((r) => [l.id, r?.products?.[product.id] || {}]).catch(() => [l.id, {}])))
      .then((pairs) => { if (live) setElsewhere(Object.fromEntries(pairs)) })
    return () => { live = false }
  }, [others, product.id])
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const stockHere = (z) => (mine ? (mine[z.title] ?? 0) : null)
  const where = (z) => others.map((l) => ({ ...l, n: elsewhere?.[l.id]?.[z.title] ?? 0 })).filter((l) => l.n > 0).sort((a, b) => b.n - a.n)
  const bump = (z, by) => setQty((q) => {
    const cap = stockHere(z)
    const n = Math.max(0, (q[z.title] || 0) + by)
    return { ...q, [z.title]: cap === null ? n : Math.min(n, Math.max(cap, 0)) }
  })
  const wh = (loc) => loc?.kind === 'warehouse'   // customers do not collect from a warehouse
  const choose = (z, loc) => setAway((a) => {
    const keep = a[z.title]?.fulfil
    const fulfil = keep && !(wh(loc) && keep === 'collect') ? keep : (wh(loc) ? 'deliver' : 'collect')
    return { ...a, [z.title]: { loc: loc.id, name: loc.name, kind: loc.kind, max: loc.n, qty: Math.min(a[z.title]?.qty || 1, loc.n), fulfil } }
  })
  const bumpAway = (z, by) => setAway((a) => {
    const cur = a[z.title]
    if (!cur) return a
    const n = Math.max(0, Math.min(cur.max, cur.qty + by))
    return { ...a, [z.title]: { ...cur, qty: n } }
  })
  const setFulfil = (z, fulfil) => setAway((a) => ({ ...a, [z.title]: { ...a[z.title], fulfil } }))

  const picks = [
    ...sizes.filter((z) => (qty[z.title] || 0) > 0).map((z) => ({ size: z, qty: qty[z.title] })),
    ...sizes.filter((z) => (away[z.title]?.qty || 0) > 0).map((z) => ({ size: z, qty: away[z.title].qty, source_id: away[z.title].loc, source_name: away[z.title].name, fulfil: away[z.title].fulfil })),
  ]
  const count = picks.reduce((n, p) => n + p.qty, 0)
  const total = picks.reduce((s, p) => s + price(product, p.size) * p.qty, 0)
  const fromAway = picks.filter((p) => p.source_id).reduce((n, p) => n + p.qty, 0)

  const shell = isMobile
    ? { alignItems: 'flex-end', padding: 0 } : { alignItems: 'center', padding: 16 }
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,20,30,0.45)', zIndex: ds.z.modal + 1, display: 'flex', justifyContent: 'center', ...shell }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label="Choose sizes"
        style={{ background: '#fff', width: '100%', maxWidth: 640, maxHeight: isMobile ? '92vh' : '90vh', display: 'flex', flexDirection: 'column', fontFamily: ds.fontDm,
          borderRadius: isMobile ? '16px 16px 0 0' : ds.radius.xxl, boxShadow: ds.modalShadow, overflow: 'hidden' }}>
        <div style={{ padding: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: ds.gray, letterSpacing: 0.5, textTransform: 'uppercase' }}>Choose sizes</div>
            <div style={{ fontSize: 19, fontWeight: 700, color: ds.dark }}>{product.title}</div>
          </div>
          <button type="button" aria-label="Close" style={stepBtn} onClick={onClose}><X size={18} /></button>
        </div>
        <div style={{ overflowY: 'auto', flex: 1 }}>
          {sizes.map((z) => {
            const n = stockHere(z)
            const out = n !== null && n <= 0
            const spots = out ? where(z) : []
            const a = away[z.title]
            const isOpen = openRow === z.title
            return (
              <div key={z.title} style={{ borderTop: `1px solid ${ds.border}`, background: isOpen ? '#F3F8F7' : (out ? '#F9FAFC' : '#fff') }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 18px', flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 150px', minWidth: 0 }}><b style={{ fontSize: 15, color: ds.dark }}>{z.title}</b></div>
                  <div style={{ fontWeight: 600, color: ds.dark }}>{naira(price(product, z))}</div>
                  <div style={{ minWidth: 96, textAlign: 'right', fontSize: 13.5 }}>
                    {n === null ? null : out ? <span style={{ color: ds.red, fontWeight: 600 }}>Out here</span>
                      : <span style={{ color: isLow(z.title, n) ? '#9A4A00' : ds.gray, fontWeight: isLow(z.title, n) ? 600 : 400 }}>{n === 1 ? 'Only 1 left' : `${n} left`}</span>}
                  </div>
                  {out ? (
                    elsewhere === null ? <span style={{ color: ds.gray, fontSize: 13 }}>Checking…</span>
                      : spots.length ? (
                        <button type="button" aria-expanded={isOpen} onClick={() => setOpenRow(isOpen ? '' : z.title)}
                          style={{ ...btnG, minHeight: 40, padding: '0 12px', color: ds.tealDark, borderColor: ds.teal, fontSize: 13.5 }}>
                          {a?.qty ? `${a.qty} from ${a.name}` : 'Other locations'} {isOpen ? '▴' : '▾'}
                        </button>
                      ) : <span style={{ color: ds.gray, fontSize: 13 }}>None anywhere</span>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button type="button" aria-label={`One less ${z.title}`} style={stepBtn} onClick={() => bump(z, -1)}><Minus size={16} /></button>
                      <div style={{ width: 34, textAlign: 'center', fontWeight: 700, fontSize: 16, color: ds.dark }}>{qty[z.title] || 0}</div>
                      <button type="button" aria-label={`One more ${z.title}`} style={{ ...stepBtn, background: ds.teal, borderColor: ds.teal, color: '#fff' }} onClick={() => bump(z, 1)}><Plus size={16} /></button>
                    </div>
                  )}
                </div>
                {isOpen && out && (
                  <div style={{ padding: '0 18px 14px', display: 'grid', gap: 10 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: ds.gray, letterSpacing: 0.5, textTransform: 'uppercase' }}>Where can it come from?</div>
                    {spots.map((l) => {
                      const sel = a?.loc === l.id
                      return (
                        <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '8px 12px', background: '#fff', borderRadius: 12,
                          border: `${sel ? 2 : 1.5}px solid ${sel ? ds.teal : ds.border}` }}>
                          <button type="button" role="radio" aria-checked={sel} onClick={() => choose(z, l)}
                            style={{ flex: '1 1 160px', display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left', background: 'none', border: 'none', padding: 0, minHeight: 40, cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark }}>
                            <span style={{ width: 20, height: 20, borderRadius: '50%', boxSizing: 'border-box', border: sel ? `6px solid ${ds.teal}` : `1.5px solid ${ds.gray}` }} />
                            <span><b style={{ fontSize: 14.5 }}>{l.name}</b><br /><span style={{ color: ds.gray, fontSize: 13 }}>{l.n} in stock</span></span>
                          </button>
                          {sel && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <button type="button" aria-label={`One less ${z.title} from ${l.name}`} style={stepBtn} onClick={() => bumpAway(z, -1)}><Minus size={16} /></button>
                              <div style={{ width: 34, textAlign: 'center', fontWeight: 700, fontSize: 16, color: ds.dark }}>{a.qty}</div>
                              <button type="button" aria-label={`One more ${z.title} from ${l.name}`} style={{ ...stepBtn, background: ds.teal, borderColor: ds.teal, color: '#fff' }} onClick={() => bumpAway(z, 1)}><Plus size={16} /></button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                    {a?.loc && (
                      <>
                        <div style={{ fontSize: 12, fontWeight: 700, color: ds.gray, letterSpacing: 0.5, textTransform: 'uppercase' }}>How does the customer get it?</div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="radiogroup" aria-label="How does the customer get it?">
                          {FULFIL.filter(([v]) => !(v === 'collect' && a.kind === 'warehouse')).map(([v, t]) => (
                            <button key={v} type="button" role="radio" aria-checked={a.fulfil === v} onClick={() => setFulfil(z, v)}
                              style={{ minHeight: 40, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontWeight: 600, fontSize: 13.5,
                                border: `1.5px solid ${a.fulfil === v ? ds.teal : ds.border}`, background: a.fulfil === v ? ds.teal : '#fff', color: a.fulfil === v ? '#fff' : ds.dark }}>
                              {v === 'collect' ? `Customer collects from ${a.name}` : v === 'deliver' ? `Deliver from ${a.name}` : t}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div style={{ padding: '14px 18px', borderTop: `1px solid ${ds.border}`, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 200px', color: ds.gray, fontSize: 13.5 }}>
            {fromAway > 0 ? <><b style={{ color: ds.dark }}>{fromAway} from another location.</b> A manager approves those before they are taken.</>
              : `Sizes at ${here?.name || 'this location'}. Tap + for each one the customer is buying.`}
          </div>
          <button type="button" disabled={!count} style={disabled({ ...btnP, minHeight: 52, fontSize: 16 }, !count)} onClick={() => onAdd(picks)}>
            {count ? `Add ${count} item${count === 1 ? '' : 's'} · ${naira(total)}` : 'Choose a size'}
          </button>
        </div>
      </div>
    </div>
  )
}
