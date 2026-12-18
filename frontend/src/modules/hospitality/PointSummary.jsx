/**
 * frontend/src/modules/hospitality/PointSummary.jsx
 * TRAIL-2 — Sales by sales point, above the order history: a card per point with what was rung up for it and a bar showing how much
 * of that was rung up from another point's till. Tap a card to look at that point; tap the amber line to see those orders.
 */
import { ds } from '../../utils/ds'
import { naira } from '../inventory/stockUi'
import { toNaira } from '../../services/hospitality.service'

const money = (k) => naira(toNaira(k))

export default function PointSummary({ cards, point, via, onPoint, onVia }) {
  if (!cards || cards.length < 2) return null                 // one point (or none) has nothing to split
  return (
    <section aria-label="Sales by sales point" style={{ display: 'grid', gap: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: ds.gray }}>Sales by sales point</div>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        {cards.map((c) => {
          const on = point === c.id
          const other = c.total_kobo > 0 ? Math.round((100 * c.elsewhere_kobo) / c.total_kobo) : 0
          const by = c.elsewhere_from.length ? `${c.elsewhere_from.join(', ')} staff` : 'other points'
          return (
            <div key={c.id || 'none'} style={{ background: '#fff', border: `${on ? 2 : 1}px solid ${on ? '#2563EB' : ds.border}`, borderRadius: 14, padding: '12px 14px', display: 'grid', gap: 4 }}>
              <button type="button" aria-pressed={on} onClick={() => onPoint(on ? '' : c.id)} disabled={!c.id}
                style={{ all: 'unset', cursor: c.id ? 'pointer' : 'default', display: 'grid', gap: 2 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                  <strong style={{ color: ds.dark, fontSize: 15 }}>{c.name}</strong>
                  <span style={{ color: ds.gray, fontSize: 12.5 }}>{c.orders} {c.orders === 1 ? 'order' : 'orders'}</span>
                </span>
                <span style={{ color: ds.dark, fontSize: 22, fontWeight: 300 }}>{money(c.total_kobo)}</span>
              </button>
              <div aria-hidden="true" style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', background: '#EEF1F6', marginTop: 4 }}>
                <span style={{ width: `${100 - other}%`, background: '#2563EB' }} />
                <span style={{ width: `${other}%`, background: '#F0B544' }} />
              </div>
              {c.elsewhere_kobo > 0
                ? <button type="button" onClick={() => onVia(c.id)} aria-pressed={on && via}
                    style={{ all: 'unset', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, color: '#1B43B8' }}>{money(c.elsewhere_kobo)} rung up by {by} ›</button>
                : <span style={{ fontSize: 12.5, color: ds.gray }}>All rung up there</span>}
            </div>)
        })}
      </div>
    </section>)
}
