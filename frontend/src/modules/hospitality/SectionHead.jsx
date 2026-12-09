// TODAY-DESK-1g: heading for each list on the Today tab (icon, label, count, rule, hint)
import { LogIn, LogOut, Moon } from 'lucide-react'
import { ds } from '../../utils/ds'

const LOOK = {
  arrival: { Icon: LogIn, icon: '#1D4ED8', text: '#1B43B8', tint: '#E8EEFD' },
  departure: { Icon: LogOut, icon: '#B45309', text: '#8A5A00', tint: '#FFF1D6' },
  staying: { Icon: Moon, icon: '#0F766E', text: '#136B3A', tint: '#DDF3E6' },
}

export function SectionHead({ kind, label, count, hint }) {
  const { Icon, icon, text, tint } = LOOK[kind]
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 10px' }}>
      <Icon size={20} color={icon} strokeWidth={2.2} aria-hidden="true" />
      <h3 style={{ margin: 0, fontSize: 14, letterSpacing: '.08em', textTransform: 'uppercase', color: text }}>{label}</h3>
      <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 24, height: 22, padding: '0 8px', borderRadius: 999, fontSize: 12, fontWeight: 700, boxSizing: 'border-box', background: count > 0 ? tint : '#EEF0F4', color: count > 0 ? text : ds.gray }}>{count}</span>
      <span style={{ flex: 1, height: 1, background: ds.border }} />
      <span style={{ fontSize: 13.5, color: ds.gray }}>{hint}</span>
    </div>
  )
}

export function NoneLine({ children }) {
  return <div style={{ background: '#EEF0F4', borderRadius: 10, padding: '14px 18px', color: '#3B4254', fontSize: 15 }}>{children}</div>
}
