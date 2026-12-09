/**
 * frontend/src/modules/hospitality/PendingBadge.jsx
 * HOSP-9d - the little red number on a tab, and the bell button that switches sound alerts on or off for this device.
 */
import { useState } from 'react'
import { Bell, BellOff } from 'lucide-react'
import { ds } from '../../utils/ds'
import { playAlert, setSoundOn, soundOn, unlockAudio } from '../../utils/sound'

export function Badge({ n }) {
  if (!n) return null
  return <span aria-label={`${n} waiting`} style={{ background: '#D92D20', color: '#fff', borderRadius: 999, minWidth: 20, height: 20, padding: '0 6px', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, marginLeft: 8 }}>{n > 99 ? '99+' : n}</span>
}

export function SoundToggle({ icon = false }) {
  const [on, setOn] = useState(soundOn)
  const flip = () => { const next = !on; setSoundOn(next); setOn(next); if (next) { unlockAudio(); playAlert('chime') } }
  return (
    <button type="button" onClick={flip} aria-pressed={on} title={on ? 'Sound alerts are on' : 'Sound alerts are off'}
      aria-label={icon ? 'Sound alerts' : undefined}
      style={icon ? { width: 42, height: 42, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10, border: `1.5px solid ${ds.border}`, background: on ? '#fff' : '#F3F4F6', color: on ? ds.dark : ds.gray, cursor: 'pointer', padding: 0 } : { minHeight: 40, padding: '0 14px', borderRadius: 999, border: `1.5px solid ${ds.border}`, background: on ? '#fff' : '#F3F4F6', color: on ? ds.dark : ds.gray, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit' }}>
      {icon ? (on ? <Bell size={18} aria-hidden="true" /> : <BellOff size={18} aria-hidden="true" />) : (on ? '🔔 Sound on' : '🔕 Sound off')}
    </button>
  )
}
