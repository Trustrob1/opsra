/**
 * frontend/src/modules/hospitality/SelectBar.jsx
 * The bar above a list of rooms: "Select all" on the left (lined up with the row checkboxes); once something is ticked it becomes
 * "N selected", "Release selected" and "Clear". It stays at the top of the screen while the list scrolls.
 */
import { useEffect, useRef } from 'react'
import { ds } from '../../utils/ds'
import { btnG, btnP } from '../inventory/stockUi'
import Ic from './BtnIcon'

export default function SelectBar({ ids, picked, setPicked, onRelease }) {
  const box = useRef(null)
  const n = picked.length
  const all = ids.length > 0 && ids.every((i) => picked.includes(i))
  useEffect(() => { if (box.current) box.current.indeterminate = n > 0 && !all }, [n, all])
  if (ids.length < 2 && n === 0) return null
  return (
    <div role="toolbar" aria-label="Select rooms" style={{ position: 'sticky', top: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: n ? '#E8EEFD' : '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, padding: '8px 16px', minHeight: 54, boxShadow: '0 2px 6px rgba(15,23,42,.06)' }}>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 12, cursor: 'pointer', fontWeight: 600, fontSize: 14.5, color: ds.dark, minHeight: 44 }}>
        <input ref={box} type="checkbox" checked={all} onChange={() => setPicked(all ? [] : ids)} style={{ width: 22, height: 22 }} />
        {n ? `${n} selected` : 'Select all'}
      </label>
      {n > 0 && (
        <span style={{ display: 'inline-flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          <button type="button" style={btnP} onClick={onRelease}><Ic n="release" />Release selected ({n})</button>
          <button type="button" style={btnG} onClick={() => setPicked([])}><Ic n="close" />Clear</button>
        </span>)}
    </div>)
}
