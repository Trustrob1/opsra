/**
 * frontend/src/modules/hospitality/StockLevels.jsx
 * STOCK-IMPORT-1: low-stock levels by group. One "warn me at or below" number for all bar drinks, all kitchen ingredients, all
 * room supplies, or one category (Beer, Linen). An item with its own number keeps it. Also the small window that sets one number
 * for the items chosen in the stock list.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { UNIT_CHOICES } from './stockUnits'
import { getStockLevels, setStockLevel, setItemsLowLevel, hospError } from '../../services/hospitality.service'
import { levelBox, levelWords, tidyNumber, sameUnit } from './stockImportLogic'

const tap = { minHeight: 44 }
const COUNTED_WORD = { pcs: 'counted in pieces', g: 'counted by weight', ml: 'counted by volume' }
const keyOf = (scope, key, unit) => `${scope}:${key}:${unit}`

function NumberBox({ label, unit, value, onChange, placeholder }) {
  const units = UNIT_CHOICES[unit]
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <input aria-label={label} inputMode="decimal" placeholder={placeholder} style={{ ...inp, minHeight: 38, width: 96 }} value={value.qty} onChange={(e) => onChange({ ...value, qty: tidyNumber(e.target.value) })} />
      <select aria-label={`${label}, unit`} style={{ ...inp, minHeight: 38, width: 84 }} value={units.some(([v]) => v === value.unit) ? value.unit : units[0][0]} onChange={(e) => onChange({ ...value, unit: e.target.value })}>
        {units.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </span>)
}

const boxOf = (level, unit) => { const [qty, u] = levelBox(level, unit); return { qty, unit: u } }

export function LevelsDialog({ property, phone, onClose, onSaved }) {
  const [data, setData] = useState(null)
  const [edit, setEdit] = useState({})                 // key -> { qty, unit } for rows the person touched
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const load = () => getStockLevels(property.id).then((d) => { setData(d); setEdit({}) }).catch((e) => setFail(hospError(e)))
  useEffect(() => { load() }, [property.id])           // eslint-disable-line react-hooks/exhaustive-deps
  const touched = Object.keys(edit).length
  const save = async () => {
    setBusy(true); setFail('')
    try {
      for (const [k, v] of Object.entries(edit)) {
        const [scope, key, unit] = k.split(':')
        await setStockLevel(property.id, { scope, key, unit, level: v.qty === '' ? null : v.qty, level_unit: v.unit })
      }
      onSaved('Low-stock levels saved.')
      await load()
    } catch (e) { setFail(hospError(e)) } finally { setBusy(false) }
  }
  const row = (scope, key, g, label, indent) => {
    const k = keyOf(scope, key, g.unit)
    const val = edit[k] || boxOf(g.level, g.unit)
    const inherited = g.level === null && g.effective != null ? `${levelWords(g.effective, g.unit)} (${g.from === 'kind' ? 'type level' : 'category'})` : ''
    return (
      <div key={k} style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : 'minmax(180px,1.4fr) 230px 70px 90px', gap: 8, alignItems: 'center', padding: '9px 12px', borderTop: `1px solid ${ds.border}` }}>
        <span style={{ paddingLeft: indent ? 18 : 0, fontWeight: indent ? 600 : 800, color: ds.dark }}>{label}<span style={{ color: ds.gray, fontWeight: 500, fontSize: 12.5 }}> · {COUNTED_WORD[g.unit]}</span></span>
        <NumberBox label={`Warn at or below, ${label}`} unit={g.unit} value={val} placeholder={inherited ? levelWords(g.effective, g.unit) : 'not set'} onChange={(v) => setEdit((x) => ({ ...x, [k]: v }))} />
        <span style={{ color: ds.gray, fontSize: 13 }}>{g.items} {g.items === 1 ? 'item' : 'items'}</span>
        <span style={{ color: ds.gray, fontSize: 13 }}>{g.own ? `${g.own} with own number` : ''}</span>
      </div>)
  }
  return (
    <Dialog title="Low-stock levels" subtitle="One number for a whole group. An item with its own number keeps it." onClose={onClose} phone={phone} width={820}>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {!data ? <div style={{ color: ds.gray }}>Loading…</div> : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, overflow: 'hidden' }}>
            {data.kinds.map((kd) => (kd.groups.length === 0
              ? <div key={kd.key} style={{ padding: '9px 12px', borderTop: `1px solid ${ds.border}`, color: ds.gray }}><b style={{ color: ds.dark }}>{kd.label}</b> · no items yet</div>
              : kd.groups.map((g) => row('kind', kd.key, g, kd.label, false))))}
            {data.categories.map((c) => c.groups.map((g) => row('category', c.id, g, c.parent ? `${c.parent} › ${c.name}` : c.name, true)))}
          </div>
          <div style={{ color: ds.gray, fontSize: 13, lineHeight: 1.5 }}>
            Most specific wins: an item's own number, then its category, then its type. Leave a box empty to follow the group above it. Changing a group never changes an item that has its own number.
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !touched)} disabled={busy || !touched} onClick={save}>{touched ? `Save ${touched} ${touched === 1 ? 'change' : 'changes'}` : 'Save changes'}</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Close</button>
          </div>
        </div>)}
    </Dialog>)
}

/** One number for the items chosen in the stock list, or back to their group's number. */
export function SetLowDialog({ items, phone, onClose, onDone }) {
  const same = sameUnit(items)
  const unit = items[0]?.unit || 'pcs'
  const [v, setV] = useState({ qty: '', unit: UNIT_CHOICES[unit][0][0] })
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const go = async (clear) => {
    setBusy(true); setFail('')
    try {
      const r = await setItemsLowLevel({ product_ids: items.map((i) => i.product_id), level: clear ? null : v.qty, level_unit: v.unit })
      onDone(clear ? `${r.changed} ${r.changed === 1 ? 'item now follows' : 'items now follow'} the group's number.` : `Low-stock level set for ${r.changed} ${r.changed === 1 ? 'item' : 'items'}.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <Dialog title="Set the low-stock level" subtitle={`${items.length} ${items.length === 1 ? 'item' : 'items'} chosen`} onClose={onClose} phone={phone} width={520}>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {!same && <div style={{ ...errBox, marginBottom: 12 }}>These items are counted differently (pieces, weight or volume), so one number does not fit all of them. Choose items counted the same way, or use the second button to return them to their group's number.</div>}
      <div style={{ color: '#475569', fontSize: 14, marginBottom: 10 }}>Warn me when stock is at or below:</div>
      <NumberBox label="Warn at or below" unit={unit} value={v} onChange={setV} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !same || !Number(v.qty))} disabled={busy || !same || !Number(v.qty)} onClick={() => go(false)}>Set for these items</button>
        <button type="button" style={disabled({ ...btnG, ...tap }, busy)} disabled={busy} onClick={() => go(true)}>Use the group's number instead</button>
      </div>
    </Dialog>)
}
