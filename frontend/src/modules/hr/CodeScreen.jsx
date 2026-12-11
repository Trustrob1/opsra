/** HR-3 — today's clock-in code, full screen, to leave on a screen at work. */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getClockCode, hrError } from '../../services/hr.service'
import { dayLong, clock } from './hrLogic'

export default function CodeScreen({ onClose }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    // asked again every minute, so a screen left on changes by itself in the morning
    const load = () => getClockCode().then((r) => { setData(r); setErr('') }).catch((e) => { setData(null); setErr(hrError(e, 'Could not load the code.')) })
    load()
    const timer = setInterval(load, 60000)
    const esc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => { clearInterval(timer); window.removeEventListener('keydown', esc) }
  }, [onClose])
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Staff clock-in code"
      style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 2, background: '#0F1B2D', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 'min(28px, 4vh)', padding: 20, textAlign: 'center', fontFamily: ds.fontDm }}>
      <button type="button" aria-label="Close" onClick={onClose} style={{ position: 'absolute', top: 14, right: 14, width: 48, height: 48, borderRadius: 12, border: 0, background: 'rgba(255,255,255,.14)', color: '#fff', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><X size={22} /></button>
      {err && <div role="alert">{err}</div>}
      {data && <>
        <div style={{ fontSize: 18, fontWeight: 700 }}>{[data.business, dayLong(data.day)].filter(Boolean).join(' · ')}</div>
        <div style={{ fontSize: 26, fontWeight: 800 }}>Staff clock-in code</div>
        <div style={{ display: 'flex', gap: 'min(22px, 2.5vw)' }}>
          {data.code.split('').map((n, i) => (
            <span key={i} style={{ width: 'min(170px, 19vw)', height: 'min(210px, 25vw)', borderRadius: 18, background: '#fff', color: '#1B1F28', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 'min(130px, 14vw)', fontWeight: 800 }}>{n}</span>
          ))}
        </div>
        <div style={{ fontSize: 17, opacity: 0.85 }}>Open My work in Opsra, tap Clock in and type this code.</div>
        <div style={{ fontSize: 14, opacity: 0.65 }}>A new code appears at {clock(`${String(data.reset_hour).padStart(2, '0')}:00`)} every day.</div>
      </>}
    </div>,
    document.body,
  )
}
