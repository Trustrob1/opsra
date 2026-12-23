/**
 * frontend/src/modules/hospitality/StarterList.jsx
 * STOCK-IMPORT-3: a list of common hotel, shortlet and restaurant items to tick. The ticked items go to the check screen
 * as rows with the amounts left blank; nothing is saved here.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { btnP, btnG, disabled } from '../inventory/stockUi'
import { STARTER_GROUPS, starterKey, starterRows, tickedIn, setGroup } from './starterLists'

const tap = { minHeight: 44 }

export default function StarterList({ onUse, onBack }) {
  const [ticked, setTicked] = useState({})
  const total = Object.keys(ticked).length
  const flip = (g, name) => setTicked((t) => { const n = { ...t }; const k = starterKey(g, name); if (n[k]) delete n[k]; else n[k] = true; return n })
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ color: '#475569', fontSize: 14, lineHeight: 1.5 }}>
        Tick what you use. Next you fill in how many you have now, what each cost and, for things you sell, the price. Anything you leave blank is added with no stock.
      </div>
      {STARTER_GROUPS.map((g) => {
        const n = tickedIn(g, ticked)
        return (
          <fieldset key={g.id} style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: '10px 14px', margin: 0 }}>
            <legend style={{ fontWeight: 800, color: ds.dark, padding: '0 6px' }}>{g.title} <span style={{ color: ds.gray, fontWeight: 500, fontSize: 13 }}>· {g.note}</span></legend>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
              <button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setTicked((t) => setGroup(t, g, n < g.items.length))}>{n < g.items.length ? 'Tick all' : 'Untick all'}</button>
              <span style={{ color: ds.gray, fontSize: 13 }}>{n} of {g.items.length} ticked</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 2 }}>
              {g.items.map(([name]) => (
                <label key={name} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 38, fontSize: 14, color: ds.dark, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!ticked[starterKey(g, name)]} onChange={() => flip(g, name)} style={{ width: 18, height: 18 }} />{name}
                </label>))}
            </div>
          </fieldset>)
      })}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, total === 0)} disabled={total === 0} onClick={() => onUse(starterRows(ticked))}>
          {total === 0 ? 'Tick at least one item' : `Continue with ${total} ${total === 1 ? 'item' : 'items'}`}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onBack}>Back</button>
      </div>
    </div>)
}
