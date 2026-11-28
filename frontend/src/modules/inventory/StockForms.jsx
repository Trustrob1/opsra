/**
 * frontend/src/modules/inventory/StockForms.jsx
 * STOCK-1 — Receive stock (one or more lines into one location, optional cost per unit) and Adjust (add, remove or set
 * the count for one product + size, with a reason). Managers only; the server checks again.
 */
import { useEffect, useState } from 'react'
import { PackagePlus, SlidersHorizontal, Plus, Trash2, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { pickStockProducts, receiveStock, adjustMany, stockError } from '../../services/inventory.service'
import StockModal from './StockModal'
import { lab, inp, btnP, btnG, disabled, errBox, sizeText, units, ADJUST_REASONS } from './stockUi'
import WhyDisabled from '../../shared/WhyDisabled'   // HINT-1

let keySeq = 0
const newKey = () => `l${++keySeq}`
const activeLocations = (locations) => (locations || []).filter((l) => l.is_active)
const firstLocation = (locations, preferred) => {
  const act = activeLocations(locations)
  return (preferred && act.find((l) => l.id === preferred)?.id) || act.find((l) => l.is_default)?.id || act[0]?.id || ''
}

/** Search box that lists products; picking one returns {id, title, sizes}. */
export function ProductSearch({ onPick, autoFocus }) {
  const [q, setQ] = useState('')
  const [list, setList] = useState([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return undefined
    let live = true
    const t = setTimeout(() => {
      pickStockProducts(q.trim()).then((r) => { if (live) setList(r?.items || []) }).catch(() => { if (live) setList([]) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, open])
  return (
    <div style={{ position: 'relative' }}>
      <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 12, top: 13 }} />
      <input style={{ ...inp, paddingLeft: 34 }} placeholder="Find a product" aria-label="Find a product" value={q} maxLength={100}
        autoFocus={autoFocus} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true) }} />
      {open && list.length > 0 && (
        <div role="listbox" style={{ position: 'absolute', left: 0, right: 0, top: 46, background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, boxShadow: ds.cardShadow, zIndex: 5, maxHeight: 260, overflowY: 'auto' }}>
          {list.map((p) => (
            <button key={p.id} type="button" role="option" aria-selected="false"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onPick(p); setQ(''); setOpen(false) }}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 10, width: '100%', padding: '10px 12px', minHeight: 44, border: 'none', background: '#fff', cursor: 'pointer', textAlign: 'left', fontSize: 14, color: ds.dark, fontFamily: ds.fontDm }}>
              <span>{p.title}</span>
              <span style={{ color: ds.gray, whiteSpace: 'nowrap' }}>{p.sizes.length ? `${p.sizes.length} sizes` : 'One size'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function LocationSelect({ locations, value, onChange, id }) {
  return (
    <div>
      <label style={lab} htmlFor={id}>Location</label>
      <select id={id} style={inp} value={value} onChange={(e) => onChange(e.target.value)}>
        {activeLocations(locations).map((l) => <option key={l.id} value={l.id}>{l.name}{l.is_default ? ' (main)' : ''}</option>)}
      </select>
    </div>
  )
}

export function ReceiveStock({ locations, preset, onClose, onDone }) {
  const [locationId, setLocationId] = useState(() => firstLocation(locations, preset?.location_id))
  const [lines, setLines] = useState(() => (preset?.product_id
    ? [{ key: newKey(), product_id: preset.product_id, title: preset.title, sizes: preset.sizes || (preset.variant ? [preset.variant] : []), variant: preset.variant || '', quantity: '', unit_cost: '' }]
    : []))
  const [ref, setRef] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const add = (p) => setLines((ls) => [...ls, { key: newKey(), product_id: p.id, title: p.title, sizes: p.sizes, variant: p.sizes.length === 1 ? p.sizes[0] : '', quantity: '', unit_cost: '' }])
  const total = lines.reduce((s, l) => s + (parseInt(l.quantity, 10) || 0), 0)
  const ready = locationId && lines.length > 0 && lines.every((l) => /^\d+$/.test(l.quantity) && Number(l.quantity) > 0
    && (!l.sizes.length || l.variant) && (l.unit_cost === '' || /^\d+(\.\d{1,2})?$/.test(l.unit_cost)))
  const why = !locationId ? 'Choose the location to save.'   // HINT-1
    : !lines.length ? 'Add at least one product to save.'
    : lines.some((l) => l.sizes.length && !l.variant) ? 'Choose the size for every product to save.'
    : lines.some((l) => !/^\d+$/.test(l.quantity) || Number(l.quantity) <= 0) ? 'Enter how many units came in for every product (whole numbers above 0).'
    : lines.some((l) => l.unit_cost !== '' && !/^\d+(\.\d{1,2})?$/.test(l.unit_cost)) ? 'Unit cost must be a number, like 25000 or 25000.50.'
    : ''

  const save = async () => {
    if (!ready || busy) return
    setBusy(true); setErr('')
    try {
      const out = await receiveStock({
        location_id: locationId, ref: ref.trim() || null, note: note.trim() || null,
        lines: lines.map((l) => ({ product_id: l.product_id, variant: l.variant || null, quantity: Number(l.quantity), ...(l.unit_cost !== '' ? { unit_cost: l.unit_cost } : {}) })),
      })
      onDone?.(`Received ${units(out.units)} unit${out.units === 1 ? '' : 's'}.`)
    } catch (e) {
      setErr(stockError(e, 'Could not save. Please try again.'))
      setBusy(false)
    }
  }

  return (
    <StockModal title="Receive stock" icon={PackagePlus} onClose={onClose} busy={busy} width={760}
      footer={<>
        <span role="status" style={{ color: ds.gray, fontSize: 13.5, marginRight: 'auto' }}>{lines.length && why ? why : total ? `${units(total)} unit${total === 1 ? '' : 's'} in` : 'Add the products that came in'}</span>
        <button type="button" style={btnG} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" style={disabled(btnP, !ready || busy)} disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : 'Add to stock'}</button>
      </>}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
        <LocationSelect id="rcv-loc" locations={locations} value={locationId} onChange={setLocationId} />
        <div><label style={lab} htmlFor="rcv-ref">Supplier or waybill (optional)</label>
          <input id="rcv-ref" style={inp} maxLength={200} value={ref} onChange={(e) => setRef(e.target.value)} /></div>
      </div>

      <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
        {lines.map((l, i) => (
          <div key={l.key} style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <b style={{ flex: 1, color: ds.dark, fontSize: 14.5 }}>{l.title}</b>
              <button type="button" aria-label={`Remove ${l.title}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                style={{ ...btnG, minHeight: 36, padding: '0 10px' }}><Trash2 size={16} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              {l.sizes.length > 0 && (
                <div><label style={lab} htmlFor={`rcv-size-${i}`}>Size</label>
                  <select id={`rcv-size-${i}`} style={{ ...inp, borderColor: l.variant ? ds.border : ds.accent }} value={l.variant} onChange={(e) => setLine(l.key, { variant: e.target.value })}>
                    <option value="">Choose the size</option>
                    {l.sizes.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select></div>
              )}
              <div><label style={lab} htmlFor={`rcv-qty-${i}`}>Units</label>
                <input id={`rcv-qty-${i}`} style={inp} inputMode="numeric" value={l.quantity} maxLength={7}
                  onChange={(e) => setLine(l.key, { quantity: e.target.value.replace(/\D/g, '') })} /></div>
              <div><label style={lab} htmlFor={`rcv-cost-${i}`}>Cost per unit ₦ (optional)</label>
                <input id={`rcv-cost-${i}`} style={inp} inputMode="decimal" value={l.unit_cost} maxLength={14}
                  onChange={(e) => setLine(l.key, { unit_cost: e.target.value.replace(/[^\d.]/g, '') })} /></div>
            </div>
          </div>
        ))}
      </div>
      <ProductSearch onPick={add} autoFocus={!lines.length} />
      <p style={{ color: ds.gray, fontSize: 12.5, margin: '6px 0 16px', display: 'flex', alignItems: 'center', gap: 6 }}><Plus size={14} />Pick each product that came in. A cost you enter becomes that size's cost price.</p>
      <div><label style={lab} htmlFor="rcv-note">Note (optional)</label>
        <input id="rcv-note" style={inp} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
    </StockModal>
  )
}

export function AdjustStock({ locations, preset, onClose, onDone }) {
  // ADJUST-MULTI-1: one location, reason and note; as many products and sizes as needed, each with its own change.
  const [locationId, setLocationId] = useState(() => firstLocation(locations, preset?.location_id))
  const line = (p, variant) => ({ key: newKey(), product_id: p.id, title: p.title, sizes: p.sizes || [], variant: variant ?? (p.sizes?.length === 1 ? p.sizes[0] : ''), mode: 'remove', quantity: '', fixed: !!preset?.variant && !!variant })
  const [lines, setLines] = useState(() => (preset?.product_id
    ? [line({ id: preset.product_id, title: preset.title, sizes: preset.sizes || (preset.variant ? [preset.variant] : []) }, preset.variant || undefined)]
    : []))
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const add = (p) => setLines((ls) => [...ls, line(p)])
  const qtyOk = (l) => /^\d+$/.test(l.quantity) && (l.mode === 'set' || Number(l.quantity) > 0)
  const dupe = lines.find((l, i) => lines.findIndex((x) => x.product_id === l.product_id && x.variant === l.variant) !== i)
  const soldBefore = reason === 'sold_before'
  const why = !locationId ? 'Choose the location to save.'   // HINT-1
    : !lines.length ? 'Add at least one product to save.'
    : lines.some((l) => l.sizes.length && !l.variant) ? 'Choose the size for every product to save.'
    : dupe ? `${dupe.title}${dupe.variant ? ` ${sizeText(dupe.variant)}` : ''} is in the list twice. Keep one line.`
    : lines.some((l) => !qtyOk(l)) ? 'Enter the units for every product (above 0 for add or remove).'
    : !reason ? 'Choose the reason to save.'
    : soldBefore && lines.some((l) => l.mode !== 'remove') ? 'Goods sold before Opsra can only be removed.'
    : reason === 'other' && !note.trim() ? 'Say what happened to save.'
    : ''
  const ready = !why

  const save = async () => {
    if (!ready || busy) return
    setBusy(true); setErr('')
    try {
      const out = await adjustMany({
        location_id: locationId, reason, note: note.trim() || null,
        lines: lines.map((l) => ({ product_id: l.product_id, variant: l.variant || null, mode: l.mode, quantity: Number(l.quantity) })),
      })
      const n = out.lines.length
      onDone?.(n === 1 ? `Saved. ${units(out.lines[0].on_hand)} on hand, ${units(out.lines[0].available)} available.` : `Saved ${n} changes.`)
    } catch (e) {
      setErr(stockError(e, 'Could not save. Please try again.'))
      setBusy(false)
    }
  }
  const modeBtn = (l, v, text) => (
    <button key={v} type="button" aria-pressed={l.mode === v} onClick={() => setLine(l.key, { mode: v })}
      style={{ ...btnG, flex: 1, minHeight: 38, padding: '0 8px', fontSize: 13.5, borderColor: l.mode === v ? ds.teal : ds.border, background: l.mode === v ? ds.mint : '#fff', color: ds.dark }}>{text}</button>
  )
  const pickReason = (v) => {
    setReason(v)
    if (v === 'sold_before') setLines((ls) => ls.map((l) => ({ ...l, mode: 'remove' })))
  }

  return (
    <StockModal title="Adjust stock" icon={SlidersHorizontal} onClose={onClose} busy={busy} width={720}
      footer={<>
        <WhyDisabled reason={busy ? '' : why} style={{ margin: 0, marginRight: 'auto' }} />
        <button type="button" style={btnG} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" style={disabled(btnP, !ready || busy)} disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : lines.length > 1 ? `Save ${lines.length} changes` : 'Save change'}</button>
      </>}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ display: 'grid', gap: 14 }}>
        <LocationSelect id="adj-loc" locations={locations} value={locationId} onChange={setLocationId} />
        <div style={{ display: 'grid', gap: 10 }}>
          {lines.map((l, i) => (
            <div key={l.key} style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <b style={{ flex: 1, color: ds.dark, fontSize: 14.5 }}>{l.title}</b>
                <button type="button" aria-label={`Remove ${l.title} from the list`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  style={{ ...btnG, minHeight: 36, padding: '0 10px' }}><Trash2 size={16} /></button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                {l.sizes.length > 0 && (
                  <div><label style={lab} htmlFor={`adj-size-${i}`}>Size</label>
                    <select id={`adj-size-${i}`} style={{ ...inp, borderColor: l.variant ? ds.border : ds.accent }} value={l.variant} disabled={l.fixed}
                      onChange={(e) => setLine(l.key, { variant: e.target.value })}>
                      <option value="">Choose the size</option>
                      {l.sizes.map((s) => <option key={s} value={s}>{sizeText(s)}</option>)}
                    </select></div>
                )}
                <div><label style={lab} htmlFor={`adj-qty-${i}`}>{l.mode === 'set' ? 'Units counted' : 'Units'}</label>
                  <input id={`adj-qty-${i}`} style={inp} inputMode="numeric" maxLength={7} value={l.quantity}
                    onChange={(e) => setLine(l.key, { quantity: e.target.value.replace(/\D/g, '') })} /></div>
              </div>
              <div style={{ display: 'flex', gap: 8 }} role="group" aria-label={`Change for ${l.title}`}>
                {modeBtn(l, 'remove', 'Remove')}
                {!soldBefore && modeBtn(l, 'add', 'Add')}
                {!soldBefore && modeBtn(l, 'set', 'Set the count')}
              </div>
            </div>
          ))}
        </div>
        <div>
          <ProductSearch onPick={add} autoFocus={!lines.length} />
          <p style={{ color: ds.gray, fontSize: 12.5, margin: '6px 0 0', display: 'flex', alignItems: 'center', gap: 6 }}><Plus size={14} />{lines.length ? 'Add another product' : 'Pick each product to change'}</p>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <div><label style={lab} htmlFor="adj-reason">Reason (for every line)</label>
            <select id="adj-reason" style={inp} value={reason} onChange={(e) => pickReason(e.target.value)}>
              <option value="">Choose a reason</option>
              {ADJUST_REASONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select></div>
          <div><label style={lab} htmlFor="adj-note">{reason === 'other' ? 'What happened' : 'Note (optional)'}</label>
            <input id="adj-note" style={inp} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={soldBefore ? 'e.g. alabi Kareem, sold 19 Nov' : ''} /></div>
        </div>
        <p style={{ color: ds.gray, fontSize: 12.5, margin: 0 }}>Stock held on unpaid invoices or sold and waiting for delivery can't be removed. Nothing is saved unless every line can be.</p>
      </div>
    </StockModal>
  )
}
