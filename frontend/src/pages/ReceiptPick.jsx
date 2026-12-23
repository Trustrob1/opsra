/**
 * frontend/src/pages/ReceiptPick.jsx
 * PAYPAGE-1 - the optional "photo of your receipt" box on every guest bank-transfer page. A dashed drop zone with a Choose photo button;
 * once a photo is chosen it shows a thumbnail, the name and a Remove link. The real file input stays (hidden) so phones open the camera or gallery.
 */
import { useEffect, useMemo, useRef } from 'react'
import { ds } from '../utils/ds'

const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

export default function ReceiptPick({ id, file, onChange }) {
  const ref = useRef(null)
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  const pick = (e) => { onChange(e.target.files?.[0] || null); e.target.value = '' }
  const input = <input ref={ref} id={id} type="file" accept="image/*" onChange={pick} style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }} tabIndex={-1} aria-label="Photo of your receipt" />
  if (file) {
    return (
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, border: `1.5px solid ${ds.teal}`, background: '#F4F8FF', borderRadius: 14, padding: 12 }}>
        {input}
        {url ? <img src={url} alt="Your receipt" style={{ width: 54, height: 54, objectFit: 'cover', borderRadius: 10, flex: 'none' }} /> : <div style={{ width: 54, height: 54, borderRadius: 10, background: '#E3EAF8', flex: 'none' }} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</div>
          <div style={{ fontSize: 12.5, color: ds.gray }}>{size(file.size)} · ready to send</div>
        </div>
        <button type="button" onClick={() => onChange(null)} style={{ background: 'none', border: 0, color: '#B42318', fontWeight: 800, fontSize: 13.5, cursor: 'pointer', padding: 8, minHeight: 44 }}>Remove</button>
      </div>)
  }
  return (
    <div style={{ position: 'relative', border: '2px dashed #B8C4DD', background: '#F8FAFE', borderRadius: 14, padding: '18px 14px', textAlign: 'center' }}>
      {input}
      <div aria-hidden="true" style={{ width: 40, height: 40, borderRadius: 99, background: ds.mint, color: ds.tealDark, fontSize: 24, fontWeight: 800, lineHeight: '40px', margin: '0 auto 8px' }}>+</div>
      <div style={{ fontWeight: 700, fontSize: 15 }}>Add a photo of your receipt</div>
      <div style={{ fontSize: 12.5, color: ds.gray, margin: '2px 0 10px' }}>Optional, but the hotel can confirm faster</div>
      <button type="button" onClick={() => ref.current?.click()} style={{ border: `1.5px solid ${ds.teal}`, background: '#fff', color: ds.tealDark, borderRadius: 12, padding: '0 18px', minHeight: 44, fontWeight: 800, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>Choose photo</button>
    </div>)
}
