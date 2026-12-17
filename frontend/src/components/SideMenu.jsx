import { ChevronDown } from 'lucide-react'
import { ds } from '../utils/ds'
import { useIsMobile } from '../hooks/useIsMobile'
import { NavSections } from './navSections'

// A module's frame. On a laptop its sections show inside the main sidebar (NAV-3); on a phone they are also a grouped dropdown here.
//   groups: [{ label, items: [{ key, label, icon: Icon, n, show, locked }] }]   (show: false hides an item)
export default function SideMenu({ title, icon: ModuleIcon, groups, value, onChange, actions, children }) {
  const isMobile = useIsMobile()
  const shown = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => i.show !== false) }))
    .filter((g) => g.items.length)
  const group = shown.find((g) => g.items.some((i) => i.key === value))
  const active = group?.items.find((i) => i.key === value)
  return (
    <div style={{ fontFamily: ds.fontDm, padding: isMobile ? 16 : '20px 28px' }}>
      <NavSections groups={groups} value={value} onChange={onChange} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: isMobile ? 14 : 18 }}>
        <div style={{ flex: 1, minWidth: 140 }}>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#1B1F28' }}>{active?.label || title}</h1>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#5B6270' }}>{active && active.label !== title ? `${title} / ${active.label}` : title}</p>
        </div>
        {actions}
      </div>
      {isMobile && (
        <div style={{ position: 'relative', marginBottom: 14 }}>
          <select aria-label={`${title} sections`} value={value} onChange={(e) => onChange(e.target.value)}
            style={{ width: '100%', minHeight: 46, padding: '0 38px 0 14px', borderRadius: 12, border: `1.5px solid ${ds.teal}`, background: '#fff', color: ds.dark, fontSize: 16, fontWeight: 600, fontFamily: ds.fontDm, appearance: 'none', WebkitAppearance: 'none' }}>
            {shown.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.items.map((i) => <option key={i.key} value={i.key}>{i.n > 0 ? `${i.label} (${i.n})` : i.label}</option>)}
              </optgroup>
            ))}
          </select>
          <ChevronDown size={19} color={ds.teal} aria-hidden="true" style={{ position: 'absolute', right: 13, top: 14, pointerEvents: 'none' }} />
        </div>
      )}
      {children}
    </div>
  )
}
