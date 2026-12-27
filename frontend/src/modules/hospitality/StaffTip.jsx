/**
 * frontend/src/modules/hospitality/StaffTip.jsx
 * STAFF-TIPS-1: a short warning at the moment of an action that is often a mistake.
 */
import { Lightbulb } from 'lucide-react'

export default function StaffTip({ title, children }) {
  return (
    <div role="status" style={{ display: 'flex', gap: 10, background: '#FFF1D6', color: '#6E4200', borderRadius: 10, padding: 12, fontSize: 14, lineHeight: 1.4 }}>
      <Lightbulb size={20} aria-hidden="true" style={{ flex: '0 0 auto', color: '#8A5300' }} />
      <div><b>{title}</b><div>{children}</div></div>
    </div>)
}
