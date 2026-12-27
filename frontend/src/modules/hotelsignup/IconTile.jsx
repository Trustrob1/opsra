/**
 * frontend/src/modules/hotelsignup/IconTile.jsx
 * HOTEL-ICONS-1: the icon square and the status pill used on the setup and check screens.
 */
import { CircleAlert, CircleCheck, CircleDashed } from 'lucide-react'
import { ds } from '../../utils/ds'

export function Tile({ icon: Icon, on }) {
  return (
    <span aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10, flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: on ? ds.teal : ds.mint, color: on ? '#fff' : ds.tealDark }}>
      <Icon size={19} />
    </span>)
}

const TONES = { ok: ['#E5F4EA', '#1B7A43', CircleCheck], fix: ['#FDE7E7', '#9B1C1C', CircleAlert], warn: ['#FFF1D6', '#8A5300', CircleAlert], none: ['#EEF0F4', '#5B6270', CircleDashed] }

export function Pill({ tone, children }) {
  const [background, color, Icon] = TONES[tone]
  return (
    <span style={{ display: 'inline-flex', gap: 5, alignItems: 'center', background, color, borderRadius: 999, padding: '4px 10px', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}>
      <Icon size={14} aria-hidden="true" />{children}
    </span>)
}
