/**
 * frontend/src/modules/hospitality/SetupShell.jsx
 * UI-REDESIGN-3 - the "Setup" page shared by the hotel modules: a back button, a title and a left menu (a stacked card on phones).
 * Daily work stays in the module's tabs; things set once live here.
 */
import { ChevronLeft } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnG, card } from '../inventory/stockUi'

/** groups: [[heading, [[id, label, Icon?], ...]], ...] */
export default function SetupShell({ backLabel, groups, active, onPick, onBack, children }) {
  const isMobile = useIsMobile()
  return (
    <div>
      <div style={{ marginBottom: 14 }}>
        <button type="button" onClick={onBack} style={{ ...btnG, minHeight: 40 }}><ChevronLeft size={16} aria-hidden="true" />Back to {backLabel}</button>
      </div>
      <h2 style={{ margin: '0 0 12px', fontSize: 20, color: ds.dark }}>Setup</h2>
      <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexDirection: isMobile ? 'column' : 'row' }}>
        <nav aria-label="Setup sections" style={{ ...(isMobile ? { width: '100%' } : { flex: '0 0 230px' }), ...card, padding: 8, boxSizing: 'border-box' }}>
          {groups.map(([group, items]) => (
            <div key={group}>
              <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.7, textTransform: 'uppercase', color: ds.gray, padding: '12px 12px 4px' }}>{group}</div>
              {items.map(([id, label, Icon]) => (
                <button key={id} type="button" aria-current={active === id ? 'page' : undefined} onClick={() => onPick(id)}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', minHeight: 44, padding: '0 12px', border: 0, borderRadius: 10, cursor: 'pointer', fontFamily: ds.fontDm,
                    background: active === id ? ds.mint : 'transparent', fontSize: 15, fontWeight: active === id ? 700 : 500, color: ds.dark }}>{Icon && <Icon size={18} aria-hidden="true" style={{ flex: '0 0 auto', color: active === id ? ds.tealDark : ds.gray }} />}{label}</button>))}
            </div>))}
        </nav>
        <div style={{ flex: 1, minWidth: 0, width: isMobile ? '100%' : undefined }}>{children}</div>
      </div>
    </div>
  )
}
