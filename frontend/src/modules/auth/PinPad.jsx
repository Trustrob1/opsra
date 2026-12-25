/** PIN-1 — six dots and a number pad. Also takes typing from a keyboard. */
import { useEffect, useState } from 'react'
import { Delete } from 'lucide-react'
import { ds } from '../../utils/ds'

export default function PinPad({ length = 6, busy, onDone, resetKey }) {
  const [v, setV] = useState('')
  useEffect(() => { setV('') }, [resetKey])
  const press = (n) => {
    if (busy || v.length >= length) return
    const next = v + n
    setV(next)
    if (next.length === length) onDone(next)
  }
  useEffect(() => {
    const key = (e) => {
      if (/^[0-9]$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') setV((x) => x.slice(0, -1))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const btn = { height: 56, borderRadius: 14, border: `1px solid ${ds.border}`, background: ds.white, color: ds.dark, fontSize: 22, fontWeight: 600, fontFamily: ds.fontDm, cursor: 'pointer' }
  return (
    <div>
      <div role="status" aria-label={`${v.length} of ${length} digits entered`} style={{ display: 'flex', justifyContent: 'center', gap: 14, margin: '4px 0 20px' }}>
        {Array.from({ length }, (_, i) => <span key={i} style={{ width: 14, height: 14, borderRadius: '50%', border: `2px solid ${ds.teal}`, background: i < v.length ? ds.teal : 'transparent' }} />)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, maxWidth: 270, margin: '0 auto' }}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => <button key={n} type="button" style={btn} disabled={busy} onClick={() => press(n)}>{n}</button>)}
        <span />
        <button type="button" style={btn} disabled={busy} onClick={() => press('0')}>0</button>
        <button type="button" aria-label="Delete last digit" style={{ ...btn, border: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setV((x) => x.slice(0, -1))}><Delete size={22} aria-hidden="true" /></button>
      </div>
    </div>
  )
}
