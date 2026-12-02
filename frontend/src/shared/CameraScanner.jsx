/**
 * frontend/src/shared/CameraScanner.jsx
 * SCAN-1 — scan barcodes with the phone (or laptop) camera. Uses the browser's own BarcodeDetector, so there is nothing
 * to install: it works in Chrome on Android and desktop Chrome / Edge. Browsers without it (iPhone Safari, Firefox) do not
 * get the camera button at all (cameraScanSupported() is false) and keep using a handheld scanner or typing.
 * onCode(code) is called for every code read (the same code is ignored for 2 seconds) and may return a short message that
 * is shown at the bottom ("Added Hotel Pillow"). With `once`, the scanner closes after the first code.
 */
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { ds } from '../utils/ds'

const WANT = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code']

function beep() {
  try { navigator.vibrate?.(60) } catch { /* not supported */ }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx(); const o = ctx.createOscillator(); const g = ctx.createGain()
    o.frequency.value = 1100; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination); o.start()
    setTimeout(() => { o.stop(); ctx.close() }, 90)
  } catch { /* no sound is fine */ }
}

export default function CameraScanner({ onCode, onClose, once = false, title = 'Scan a barcode' }) {
  const video = useRef(null)
  const latest = useRef(onCode)
  const closer = useRef(onClose)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [count, setCount] = useState(0)
  useEffect(() => { latest.current = onCode; closer.current = onClose })   // always the newest handlers, so the camera never restarts
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') closer.current() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])

  useEffect(() => {
    let stopped = false
    let stream = null
    let timer = null
    let busy = false
    const seen = { code: '', at: 0 }
    const handle = async (code) => {
      const now = Date.now()
      if (busy || (code === seen.code && now - seen.at < 2000)) return
      busy = true; seen.code = code; seen.at = now
      beep()
      try {
        const out = await latest.current(code)
        if (stopped) return
        setCount((n) => n + 1)
        setMsg(typeof out === 'string' ? out : 'Scanned.')
        if (once) closer.current()
      } catch { if (!stopped) setMsg('Could not read that one. Try again.') } finally { busy = false }
    }
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return }
        video.current.srcObject = stream
        await video.current.play()
        const have = await window.BarcodeDetector.getSupportedFormats()
        const det = new window.BarcodeDetector({ formats: WANT.filter((f) => have.includes(f)) })
        const tick = async () => {
          if (stopped) return
          try {
            const found = await det.detect(video.current)
            if (found[0]?.rawValue) await handle(String(found[0].rawValue))
          } catch { /* a frame that cannot be read: try the next */ }
          timer = setTimeout(tick, 180)
        }
        tick()
      } catch (e) {
        if (stopped) return
        setErr(e?.name === 'NotAllowedError' ? 'The camera is blocked. Allow the camera for this site in your browser settings, then try again.'
          : e?.name === 'NotFoundError' ? 'No camera was found on this device.' : 'Could not start the camera.')
      }
    }
    start()
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [once])

  return (
    <div role="dialog" aria-modal="true" aria-label={title}
      style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 5, background: '#000', display: 'flex', flexDirection: 'column', fontFamily: ds.fontDm }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', color: '#fff' }}>
        <b style={{ fontSize: 17 }}>{title}</b>
        <button type="button" aria-label="Close the camera" onClick={onClose}
          style={{ width: 44, height: 44, borderRadius: 12, border: '1.5px solid rgba(255,255,255,.5)', background: 'transparent', color: '#fff', display: 'grid', placeItems: 'center', cursor: 'pointer' }}><X size={20} /></button>
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <video ref={video} playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        {!err && <div aria-hidden="true" style={{ position: 'absolute', left: '10%', right: '10%', top: '32%', height: '22%', border: '3px solid rgba(255,255,255,.9)', borderRadius: 14, boxShadow: '0 0 0 9999px rgba(0,0,0,.35)' }} />}
        {err && <div role="alert" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24, color: '#fff', textAlign: 'center', fontSize: 16 }}>{err}</div>}
      </div>
      <div style={{ padding: 16, background: '#111', color: '#fff', display: 'grid', gap: 10 }}>
        <div role="status" style={{ fontSize: 15, minHeight: 22 }}>{msg || (err ? '' : 'Point the camera at the barcode.')}</div>
        <button type="button" onClick={onClose}
          style={{ minHeight: 52, borderRadius: 12, border: 'none', background: ds.teal, color: '#fff', fontSize: 16, fontWeight: 600, cursor: 'pointer', fontFamily: ds.fontDm }}>
          {count ? `Done · ${count} scanned` : 'Close'}</button>
      </div>
    </div>
  )
}
