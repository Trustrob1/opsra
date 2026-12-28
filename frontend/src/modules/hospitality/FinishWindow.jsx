/**
 * frontend/src/modules/hospitality/FinishWindow.jsx
 * HOTEL-SETUP-GAPS-1: the window of a guided "Finish setting up" step. A box on a computer, the whole screen on a phone.
 */
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { ds } from '../../utils/ds'

export default function FinishWindow({ title, sub, phone, onClose, children }) {
  const box = useRef(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const before = document.activeElement
    const key = (e) => { if (e.key === 'Escape') close.current() }
    document.addEventListener('keydown', key)
    document.body.style.overflow = 'hidden'
    box.current?.focus()
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = ''; before?.focus?.() }
  }, [])
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1200, background: phone ? '#fff' : 'rgba(15,27,45,.45)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: phone ? 0 : '32px 16px', overflowY: 'auto', fontFamily: ds.fontDm }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} style={{ width: '100%', maxWidth: phone ? 'none' : 640, background: '#fff', borderRadius: phone ? 0 : 16, outline: 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 60, padding: '0 20px', borderBottom: `1px solid ${ds.border}` }}>
          <div><b style={{ fontSize: 17, color: ds.dark }}>{title}</b>{sub && <div style={{ fontSize: 13, color: ds.gray }}>{sub}</div>}</div>
          <button type="button" aria-label="Close" onClick={onClose} style={{ width: 44, height: 44, flex: '0 0 auto', border: 0, background: 'none', cursor: 'pointer', color: ds.gray }}><X size={20} aria-hidden="true" /></button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '18px 20px 24px' }}>{children}</div>
      </div>
    </div>
  )
}
