/**
 * frontend/src/modules/hospitality/MinibarItems.jsx
 * MB-UI-1 - what every mini-bar holds, in a side panel (it is set up once, so it no longer sits above the daily work).
 * Removing an item asks first.
 */
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { lab, inp, btnP, btnG, disabled, naira, errBox } from '../inventory/stockUi'
import { saveMinibarItem, removeMinibarItem, hospError, toKobo, toNaira } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const digits = (v) => String(v).replace(/[^0-9]/g, '')
const amount = (v) => String(v).replace(/[^0-9.]/g, '')
const EMPTY = { product_id: '', par: '2', price: '' }

function EditRow({ item, busy, onSave, onCancel }) {
  const [par, setPar] = useState(String(item.par))
  const [price, setPrice] = useState(String(toNaira(item.price_kobo)))
  const off = busy || !Number(par) || !Number(price)
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', width: '100%' }}>
      <b style={{ color: ds.dark, width: '100%' }}>{item.label}</b>
      <div style={{ width: 100 }}><label style={lab} htmlFor={`ep-${item.product_id}`}>Per room</label><input id={`ep-${item.product_id}`} inputMode="numeric" style={{ ...inp, ...tap }} value={par} onChange={(e) => setPar(digits(e.target.value))} /></div>
      <div style={{ width: 130 }}><label style={lab} htmlFor={`er-${item.product_id}`}>Guest pays (₦)</label><input id={`er-${item.product_id}`} inputMode="decimal" style={{ ...inp, ...tap }} value={price} onChange={(e) => setPrice(amount(e.target.value))} /></div>
      <button type="button" style={disabled({ ...btnP, ...tap }, off)} disabled={off} onClick={() => onSave(par, price)}>Save</button>
      <button type="button" style={{ ...btnG, ...tap }} onClick={onCancel}>Cancel</button>
    </div>
  )
}

export default function MinibarItems({ property, setup, phone, onChanged, onClose }) {
  const [f, setF] = useState(EMPTY)
  const [edit, setEdit] = useState('')
  const [removing, setRemoving] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const panel = useRef(null)
  useEffect(() => { const before = document.activeElement; panel.current?.focus(); return () => before?.focus?.() }, [])
  const run = async (fn, done) => { setBusy(true); setErr(''); try { await fn(); done?.(); onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const save = (pid, par, price) => run(() => saveMinibarItem(property.id, { product_id: pid, par: Number(par), price_kobo: toKobo(price) }), () => { setEdit(''); setF(EMPTY) })
  const ok = f.product_id && Number(f.par) >= 1 && Number(f.price) > 0
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 1, background: 'rgba(15,27,45,.45)', display: 'flex', justifyContent: 'flex-end' }} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Mini-bar items" tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
        style={{ width: phone ? '100%' : 440, maxWidth: '100%', height: '100%', overflowY: 'auto', background: '#fff', boxSizing: 'border-box', padding: phone ? 14 : 20, outline: 'none', fontFamily: ds.fontDm }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>Mini-bar items</h2>
          <button type="button" aria-label="Close" style={{ ...btnG, minWidth: 44, minHeight: 44, padding: 0, justifyContent: 'center' }} onClick={onClose}><X size={18} /></button>
        </div>
        <div style={{ color: ds.gray, fontSize: 13.5, margin: '2px 0 8px' }}>What every room holds, and what the guest pays.</div>
        {err && <div style={errBox} role="alert">{err}</div>}
        {!setup.bar_set && <div style={{ color: '#9A4B00', fontSize: 14, marginBottom: 8 }}>Choose where drinks are sold from in Home › Setup › Hotel settings first, so restocking can take drinks out of it.</div>}
        {setup.items.length === 0 && <div style={{ color: ds.gray, fontSize: 14, margin: '8px 0' }}>Nothing yet. Add the drinks and snacks every room should have.</div>}
        {setup.items.map((i) => (
          <div key={i.product_id} style={{ borderBottom: `1px solid ${ds.border}`, padding: '10px 0' }}>
            {edit === i.product_id ? <EditRow item={i} busy={busy} onSave={(par, price) => save(i.product_id, par, price)} onCancel={() => setEdit('')} /> : (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ color: ds.dark, fontSize: 15 }}>{i.label}</b>
                  <div style={{ color: ds.gray, fontSize: 13 }}>{i.par} per room · {naira(toNaira(i.price_kobo))}{i.in_bar !== null && i.in_bar !== undefined && ` · ${i.in_bar} in stock`}</div>
                </div>
                <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setEdit(i.product_id); setRemoving('') }}>Edit</button>
                <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setRemoving(i.product_id)}>Remove</button>
              </div>)}
            {removing === i.product_id && (
              <div role="alertdialog" aria-label={`Remove ${i.label}`} style={{ marginTop: 8, padding: 12, border: '1px solid #F2B8B8', background: '#FEF3F3', borderRadius: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: ds.dark }}>Remove {i.label} from every mini-bar?</div>
                <div style={{ color: ds.gray, fontSize: 13, margin: '4px 0 10px' }}>Staff will stop counting it in all rooms.</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" style={disabled({ ...btnP, minHeight: 40, background: '#B42318', borderColor: '#B42318' }, busy)} disabled={busy} onClick={() => run(() => removeMinibarItem(property.id, i.product_id), () => setRemoving(''))}>Remove {i.label}</button>
                  <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setRemoving('')}>Keep it</button>
                </div>
              </div>)}
          </div>))}
        {setup.options.length > 0 && (
          <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14, marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'end' }}>
            <b style={{ width: '100%', fontSize: 14, color: ds.dark }}>Add an item</b>
            <div style={{ width: '100%' }}><label style={lab} htmlFor="mb-item">From {setup.bar_name || 'drinks stock'}</label>
              <select id="mb-item" style={{ ...inp, ...tap, width: '100%' }} value={f.product_id} onChange={(e) => setF({ ...f, product_id: e.target.value })}>
                <option value="">Choose…</option>{setup.options.map((o) => <option key={o.product_id} value={o.product_id}>{o.label}</option>)}</select></div>
            <div style={{ width: 100 }}><label style={lab} htmlFor="mb-par">Per room</label><input id="mb-par" inputMode="numeric" style={{ ...inp, ...tap }} value={f.par} onChange={(e) => setF({ ...f, par: digits(e.target.value) })} /></div>
            <div style={{ width: 140 }}><label style={lab} htmlFor="mb-price">Guest pays (₦)</label><input id="mb-price" inputMode="decimal" style={{ ...inp, ...tap }} value={f.price} onChange={(e) => setF({ ...f, price: amount(e.target.value) })} /></div>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !ok)} disabled={busy || !ok} onClick={() => save(f.product_id, f.par, f.price)}>Add item</button>
          </div>)}
        {(setup.not_in_pieces || []).length > 0 && <div role="note" style={{ color: ds.gray, fontSize: 13, marginTop: 12 }}>Not in the list: {setup.not_in_pieces.join(', ')}. {setup.not_in_pieces.length === 1 ? 'It is' : 'These are'} counted in ml or grams, and a mini-bar counts whole items. To add {setup.not_in_pieces.length === 1 ? 'it' : 'them'}, change the unit to pieces on Restaurant &amp; Bar › Stock.</div>}
        {setup.options.length === 0 && setup.items.length > 0 && <div style={{ color: ds.gray, fontSize: 13, marginTop: 12 }}>Only drinks and snacks counted in pieces can go in a mini-bar. Add more on Restaurant &amp; Bar › Stock.</div>}
      </div>
    </div>
  )
}
