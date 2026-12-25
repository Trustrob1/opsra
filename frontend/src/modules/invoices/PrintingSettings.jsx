/**
 * frontend/src/modules/invoices/PrintingSettings.jsx
 * PRINT-SET-1 — this device's printing choices: paper size, automatic printing, test receipt. A side panel on a computer,
 * a sheet from the bottom on a phone. Kept on the device, so every member of staff can set their own computer.
 */
import { useEffect, useState } from 'react'
import { Printer, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { autoPrintOn, setAutoPrint, paperWidth, setPaperWidth, printTest } from './printSlip'

const SIZES = [[80, 'Counter printer', 26], [58, 'Small or handheld', 19]]

export default function PrintingSettings({ mobile, onClose }) {
  const [mm, setMm] = useState(paperWidth)
  const [auto, setAuto] = useState(autoPrintOn)
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  const place = mobile ? { left: 0, right: 0, bottom: 0, maxHeight: '90vh', borderRadius: '18px 18px 0 0' } : { top: 0, right: 0, bottom: 0, width: 350 }
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: ds.z.modal }}>
      <div role="dialog" aria-modal="true" aria-label="Printing" onClick={(e) => e.stopPropagation()} style={{ position: 'fixed', ...place, background: ds.white, overflowY: 'auto', fontFamily: ds.fontDm, color: ds.dark }}>
        <div style={{ display: 'flex', alignItems: 'center', minHeight: 60, padding: '0 8px 0 20px', borderBottom: `1px solid ${ds.border}` }}>
          <h2 style={{ flex: 1, fontSize: 17, fontWeight: 800, margin: 0 }}>Printing</h2>
          <button type="button" aria-label="Close" autoFocus onClick={onClose} style={{ width: 44, height: 44, border: 0, background: 'none', color: ds.gray, cursor: 'pointer' }}><X size={20} aria-hidden="true" /></button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: 20, paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>Paper size</div>
            <div style={{ display: 'flex', gap: 10 }}>
              {SIZES.map(([size, note, w]) => (
                <button key={size} type="button" aria-pressed={mm === size} onClick={() => { setPaperWidth(size); setMm(size) }}
                  style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '14px 8px', borderRadius: 12, cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark,
                    border: mm === size ? `2px solid ${ds.teal}` : `1px solid ${ds.border}`, background: mm === size ? ds.mint : ds.white }}>
                  <span aria-hidden="true" style={{ width: w, height: 34, border: `1.5px solid ${ds.gray}`, borderRadius: 2, background: ds.white }} />
                  <span style={{ fontSize: 15, fontWeight: 700 }}>{size}mm</span>
                  <span style={{ fontSize: 12, color: ds.gray }}>{note}</span>
                </button>))}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>Print receipts automatically</div>
              <div style={{ fontSize: 13, color: ds.gray }}>The print box opens after each payment</div>
            </div>
            <button type="button" role="switch" aria-checked={auto} aria-label="Print receipts automatically" onClick={() => { setAutoPrint(!auto); setAuto(!auto) }}
              style={{ width: 46, height: 28, border: 0, borderRadius: 999, background: auto ? ds.teal : '#B9C0CC', position: 'relative', flex: 'none', cursor: 'pointer' }}>
              <span style={{ position: 'absolute', top: 3, left: auto ? 21 : 3, width: 22, height: 22, borderRadius: '50%', background: ds.white }} />
            </button>
          </div>
          <button type="button" onClick={printTest} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, borderRadius: 9, border: `1px solid ${ds.teal}`, background: ds.white, color: ds.tealDark, fontSize: 14, fontWeight: 700, fontFamily: ds.fontDm, cursor: 'pointer' }}>
            <Printer size={18} aria-hidden="true" />Print a test receipt
          </button>
          <div style={{ fontSize: 12, color: ds.gray }}>These settings stay on this device only.</div>
        </div>
      </div>
    </div>
  )
}
