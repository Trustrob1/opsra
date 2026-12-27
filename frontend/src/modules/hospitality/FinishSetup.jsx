/**
 * frontend/src/modules/hospitality/FinishSetup.jsx
 * HOTEL-OPENING-STOCK-2: what is left after approval, on Home. The next thing to do is at the top.
 */
import { ChevronRight, CircleCheck, CircleDashed } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG } from '../inventory/stockUi'

const LATER = ['recipes', 'supplies']      // can wait: they never stop a sale
const rank = (t) => (t.done ? 1 : LATER.includes(t.key) ? 2 : 0)

export default function FinishSetup({ todo, phone, onGo }) {
  const list = todo || []
  if (!list.some((t) => !t.done)) return null
  const done = list.filter((t) => t.done).length
  const sorted = [...list].sort((a, b) => rank(a) - rank(b))
  return (
    <section style={{ ...card, marginBottom: 16 }} aria-labelledby="finish-setup">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
        <h2 id="finish-setup" style={{ margin: 0, fontSize: 18, color: ds.dark }}>Finish setting up</h2>
        <span style={{ fontSize: 13, color: ds.gray, whiteSpace: 'nowrap' }}>{done} of {list.length} done</span>
      </div>
      <div style={{ height: 8, borderRadius: 999, background: '#EEF0F4', margin: '10px 0 6px' }}>
        <div style={{ width: `${Math.round((done / list.length) * 100)}%`, height: 8, borderRadius: 999, background: ds.tealDark }} />
      </div>
      {sorted.map((t) => (
        <div key={t.key} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
          {t.done ? <CircleCheck size={22} color="#1B7A43" aria-label="Done" /> : <CircleDashed size={22} color="#8A5300" aria-label="Not done" />}
          <div style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
            <b style={{ color: ds.dark }}>{t.title}</b>
            <div style={{ fontSize: 14, color: ds.gray }}>{t.text}</div>
          </div>
          {t.action && <button type="button" onClick={() => onGo(t)} style={{ ...(t === sorted[0] ? btnP : btnG), display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: 44, width: phone ? '100%' : 'auto' }}>
            {t.action}<ChevronRight size={16} aria-hidden="true" /></button>}
        </div>))}
    </section>
  )
}
