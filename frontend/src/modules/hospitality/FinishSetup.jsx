/**
 * frontend/src/modules/hospitality/FinishSetup.jsx
 * HOTEL-OPENING-STOCK-2: what is left after approval, on Home. The next thing to do is at the top.
 * HOTEL-SETUP-GAPS-1: stays until it is done; finished lines are folded away, and an optional line is not counted.
 */
import { useState } from 'react'
import { ChevronRight, CircleCheck, CircleDashed } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG } from '../inventory/stockUi'

const LATER = ['recipes', 'supplies']      // can wait: they never stop a sale
const rank = (t) => (t.optional ? 3 : LATER.includes(t.key) ? 2 : 0)

export default function FinishSetup({ todo, phone, onGo }) {
  const [show, setShow] = useState(false)
  const list = todo || []
  const counted = list.filter((t) => !t.optional)
  if (!counted.some((t) => !t.done)) return null
  const done = counted.filter((t) => t.done).length
  const open = list.filter((t) => !t.done).sort((a, b) => rank(a) - rank(b))
  const finished = list.filter((t) => t.done)

  const line = (t) => (
    <div key={t.key} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
      {t.done ? <CircleCheck size={22} color="#1B7A43" aria-label="Done" /> : <CircleDashed size={22} color={t.optional ? '#8A93A3' : '#8A5300'} aria-label="Not done" />}
      <div style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <b style={{ color: ds.dark }}>{t.title}</b>
        {t.optional && <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, color: ds.gray, border: `1px solid ${ds.border}`, borderRadius: 999, padding: '2px 8px' }}>Optional</span>}
        <div style={{ fontSize: 14, color: ds.gray }}>{t.text}</div>
      </div>
      {t.action && <button type="button" onClick={() => onGo(t)} style={{ ...(t === open[0] ? btnP : btnG), display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: 44, width: phone ? '100%' : 'auto' }}>
        {t.action}<ChevronRight size={16} aria-hidden="true" /></button>}
    </div>)

  return (
    <section style={{ ...card, marginBottom: 16 }} aria-labelledby="finish-setup">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
        <h2 id="finish-setup" style={{ margin: 0, fontSize: 18, color: ds.dark }}>Finish setting up</h2>
        <span style={{ fontSize: 13, color: ds.gray, whiteSpace: 'nowrap' }}>{done} of {counted.length} done</span>
      </div>
      <div style={{ height: 8, borderRadius: 999, background: '#EEF0F4', margin: '10px 0 6px' }}>
        <div style={{ width: `${Math.round((done / counted.length) * 100)}%`, height: 8, borderRadius: 999, background: ds.tealDark }} />
      </div>
      {open.map(line)}
      {finished.length > 0 && (
        <div style={{ borderTop: `1px solid ${ds.border}` }}>
          <button type="button" aria-expanded={show} onClick={() => setShow(!show)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, width: '100%', minHeight: 44, alignItems: 'center', border: 0, background: 'none', padding: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, color: ds.gray }}>
            <span style={{ display: 'inline-flex', gap: 12, alignItems: 'center' }}><CircleCheck size={22} color="#1B7A43" aria-hidden="true" />{finished.length} done</span>
            <b style={{ color: ds.tealDark }}>{show ? 'Hide' : 'Show'}</b>
          </button>
          {show && finished.map(line)}
        </div>)}
    </section>
  )
}
