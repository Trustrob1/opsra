/**
 * frontend/src/modules/inventory/CompareLocations.jsx
 * COMPARE-LOC-1 - Inventory > Compare locations: every product size against every place, with a total, a value line, and four
 * simple filters (search, category, which places, low stock only). Units / Value switch and a download Excel opens.
 * Read-only: it changes nothing. Works the same for every business type (hotel places and showrooms alike).
 */
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Download, Search } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getStock, stockError } from '../../services/inventory.service'
import { card, inp, btnG, sizeText, th, td } from './stockUi'
import { buildCompare, categories, cellText, compareCsv, moneyShort, moneyText, qtyText, shownPlaces } from './compareLogic'

const TONE = {
  low: { background: '#FFF3E0', color: '#C05A00' },
  out: { background: '#FDECEA', color: '#B42318' },
}

export default function CompareLocations({ onBack }) {
  const isMobile = useIsMobile()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [picked, setPicked] = useState([])          // empty = every active place
  const [low, setLow] = useState(false)
  const [mode, setMode] = useState('units')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let alive = true
    getStock().then((r) => { if (alive) { setData(r); setErr('') } })
      .catch((e) => { if (alive) { setErr(stockError(e, 'Could not load your stock. Please refresh.')); setData({ items: [], locations: [] }) } })
    return () => { alive = false }
  }, [])

  const items = useMemo(() => data?.items || [], [data])
  const locations = useMemo(() => data?.locations || [], [data])
  const places = useMemo(() => shownPlaces(locations, items, picked), [locations, items, picked])
  const model = useMemo(() => buildCompare(items, places, { q, category, low }), [items, places, q, category, low])
  const cats = useMemo(() => categories(items), [items])
  const valueMode = mode === 'value' && model.canValue
  const active = locations.filter((l) => l.is_active)

  const placeLabel = !picked.length ? `All ${active.length} places` : picked.length === 1 ? locations.find((l) => l.id === picked[0])?.name || '1 place' : `${picked.length} places`
  const chipOn = { border: `2px solid ${ds.teal}`, background: ds.mint, color: ds.dark }
  const chipBase = { padding: '0 14px', minHeight: 40, borderRadius: 12, border: `1.5px solid ${ds.border}`, background: '#fff', color: ds.dark, fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: ds.fontDm, display: 'inline-flex', alignItems: 'center', gap: 8 }

  const download = () => {
    const blob = new Blob(['\uFEFF' + compareCsv(model, places, valueMode ? 'value' : 'units')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'stock-by-location.csv'; a.click(); URL.revokeObjectURL(a.href)
  }

  const sticky = { position: 'sticky', left: 0, background: '#fff', zIndex: 1 }
  const cell = (c, unit) => {
    const text = cellText(c, unit, valueMode ? 'value' : 'units')
    const tone = TONE[c.state]
    return (
      <td key={c.id} style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap', color: !c.has ? '#C4C9D2' : c.state === 'zero' ? ds.gray : ds.dark }}
        title={c.has ? `${qtyText(c.on_hand, unit)} on hand${c.transit ? `, ${qtyText(c.transit, unit)} on the way` : ''}` : 'Never kept here'}>
        {tone ? <span style={{ ...tone, borderRadius: 8, padding: '3px 9px', fontWeight: 700, display: 'inline-block' }}>{text}</span> : text}
        {c.transit ? <div style={{ color: ds.gray, fontSize: 11.5 }}>+{qtyText(c.transit, unit)} on the way</div> : null}
      </td>
    )
  }

  return (
    <div>
      <button type="button" onClick={onBack} style={{ border: 'none', background: 'none', color: ds.teal, fontWeight: 700, fontSize: 14, cursor: 'pointer', padding: 0, marginBottom: 10, display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: ds.fontDm }}>
        <ChevronLeft size={16} />Stock
      </button>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 600, color: ds.dark }}>Compare locations</h2>
          <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 2 }}>Every product against every place. Amber means low, red means none left.</div>
        </div>
        {model.rows.length > 0 && <button type="button" style={btnG} onClick={download}><Download size={16} />Download for Excel</button>}
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12, position: 'relative' }}>
        <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 320 }}>
          <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 12, top: 13 }} />
          <input style={{ ...inp, paddingLeft: 34 }} placeholder="Search product, size or SKU" aria-label="Search product, size or SKU" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
        </div>
        {cats.length > 0 && (
          <select aria-label="Category" style={{ ...inp, width: 'auto', minWidth: 160 }} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} style={{ ...chipBase, ...(picked.length ? chipOn : {}) }}>{placeLabel} ▾</button>
        <button type="button" aria-pressed={low} onClick={() => setLow((v) => !v)} style={{ ...chipBase, ...(low ? chipOn : {}) }}>
          <span aria-hidden="true" style={{ width: 16, height: 16, borderRadius: 5, border: `2px solid ${low ? ds.teal : '#B8BFCC'}`, background: low ? ds.teal : '#fff', color: '#fff', fontSize: 11, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{low ? '✓' : ''}</span>
          Low stock only
        </button>
        <span style={{ flex: 1 }} />
        {model.canValue && (
          <div role="group" aria-label="Show" style={{ display: 'inline-flex', background: ds.light, borderRadius: 12, padding: 3 }}>
            {[['units', 'Units'], ['value', 'Value']].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}
                style={{ border: 'none', borderRadius: 9, padding: '7px 16px', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: ds.fontDm, background: mode === k ? '#fff' : 'transparent', color: mode === k ? ds.dark : ds.gray, boxShadow: mode === k ? '0 1px 3px rgba(0,0,0,.12)' : 'none' }}>{l}</button>
            ))}
          </div>
        )}
        {open && (
          <div role="dialog" aria-label="Choose places" style={{ ...card, position: 'absolute', top: 48, left: isMobile ? 0 : 340, zIndex: 5, padding: 12, minWidth: 220, boxShadow: '0 8px 24px rgba(0,0,0,.14)' }}>
            {active.map((l) => (
              <label key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 4px', fontSize: 14, color: ds.dark, cursor: 'pointer' }}>
                <input type="checkbox" checked={!picked.length || picked.includes(l.id)}
                  onChange={() => setPicked((p) => { const base = p.length ? p : active.map((x) => x.id); const next = base.includes(l.id) ? base.filter((x) => x !== l.id) : [...base, l.id]; return next.length === active.length || !next.length ? [] : next })} />
                {l.name}
              </label>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" style={{ ...btnG, minHeight: 34, padding: '0 12px' }} onClick={() => setPicked([])}>All places</button>
              <button type="button" style={{ ...btnG, minHeight: 34, padding: '0 12px' }} onClick={() => setOpen(false)}>Done</button>
            </div>
          </div>
        )}
      </div>

      {err && <p role="alert" style={{ color: ds.red }}>{err}</p>}
      {!data && <p style={{ color: ds.gray }}><Loading list /></p>}
      {data && model.rows.length === 0 && !err && (
        <div style={{ ...card, textAlign: 'center', padding: 36 }}>
          <p style={{ color: ds.dark, fontWeight: 600, margin: '0 0 4px' }}>{q || category || low || picked.length ? 'Nothing matches these filters' : 'No stock to compare yet'}</p>
          <p style={{ color: ds.gray, margin: 0 }}>{q || category || low || picked.length ? 'Try another filter, or choose all places.' : 'Once stock is received into your places, it shows here side by side.'}</p>
        </div>
      )}
      {data && model.rows.length > 0 && (
        <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: ds.light, color: ds.gray, textAlign: 'left' }}>
                <th style={{ ...th, ...sticky, background: ds.light, minWidth: 180 }}>Product</th>
                {places.map((p) => <th key={p.id} style={{ ...th, textAlign: 'right' }}>{p.name}{p.is_active ? '' : ' (off)'}</th>)}
                <th style={{ ...th, textAlign: 'right' }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {model.rows.map((r) => (
                <tr key={r.key} style={{ borderTop: `1px solid ${ds.border}` }}>
                  <td style={{ ...td, ...sticky, fontWeight: 600, color: ds.dark }}>{r.item.title}
                    <div style={{ color: ds.gray, fontWeight: 400, fontSize: 12 }}>{sizeText(r.item.variant)}{r.item.category ? ` · ${r.item.category}` : ''}</div>
                  </td>
                  {r.cells.map((c) => cell(c, r.item.unit))}
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {valueMode ? (r.value === null ? '—' : moneyShort(r.value)) : qtyText(r.total, r.item.unit)}
                  </td>
                </tr>
              ))}
              {model.canValue && (
                <tr style={{ borderTop: `2px solid ${ds.border}`, background: ds.light }}>
                  <td style={{ ...td, ...sticky, background: ds.light, fontWeight: 700, color: ds.dark }}>Value at cost price
                    <div style={{ color: ds.gray, fontWeight: 400, fontSize: 12 }}>{model.anyCost ? 'on hand, products shown above' : 'no cost prices set yet'}</div>
                  </td>
                  {model.valueByPlace.map((v, i) => <td key={places[i].id} style={{ ...td, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{model.anyCost ? moneyShort(v) : '—'}</td>)}
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }} title={model.anyCost ? moneyText(model.valueTotal) : undefined}>{model.anyCost ? moneyShort(model.valueTotal) : '—'}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {data && model.canValue && model.anyCost && model.missingCost > 0 && (
        <p style={{ color: ds.gray, fontSize: 13, margin: '10px 2px 0' }}>{model.missingCost} product size{model.missingCost === 1 ? '' : 's'} shown {model.missingCost === 1 ? 'has' : 'have'} no cost price, so the value line is understated.</p>
      )}
    </div>
  )
}
