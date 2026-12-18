/**
 * frontend/src/pages/guestKit.jsx
 * GUEST-UI-1 - one look for every page a guest opens from the room QR code (and the restaurant table code): sand background, navy ink, one blue accent,
 * rounded cards, coloured icon tiles, a top bar with a back button and a bottom action bar. Presentation only: no data or payments in here.
 */
/* eslint-disable react-refresh/only-export-components */
import { useState } from 'react'

export const T = {
  BG: '#F6F3EE', INK: '#14213D', MUTE: '#6B7280', LINE: '#E8E3DA', ACC: '#1F4FD8', ACCS: '#E8EEFD',
  GOOD: '#17803D', GOODS: '#E3F4E9', WARN: '#8A5A00', WARNS: '#FFF1D6', BAD: '#B42318', BADS: '#FDECEA',
  font: "'Hanken Grotesk', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif",
  shadow: '0 1px 2px rgba(20,33,61,.05), 0 6px 18px rgba(20,33,61,.05)',
}
const { BG, INK, MUTE, LINE, ACC, ACCS, GOOD, GOODS, WARN, WARNS, BAD, BADS } = T

const PATHS = {"food": "<path d=\"M3 18.5h18M5 18.5a7 7 0 0 1 14 0M12 8.5v-2M10.2 6.5h3.6\"/><path d=\"M3 21.5h18\"/>", "shirt": "<path d=\"M8.5 3.5 3 6.5l2 4 2.5-1V20.5h9V9.5l2.5 1 2-4-5.5-3a3.5 3.5 0 0 1-7 0z\"/>", "car": "<path d=\"M3 17v-3.5c0-.8.4-1.5 1.1-1.8L6 10l1.6-2.6A2 2 0 0 1 9.3 6.5h5.4a2 2 0 0 1 1.7.9L18 10l1.9.7c.7.3 1.1 1 1.1 1.8V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z\"/><circle cx=\"7.5\" cy=\"18\" r=\"1.8\"/><circle cx=\"16.5\" cy=\"18\" r=\"1.8\"/><path d=\"M7 2.8c.7.9 1 1.4 1 1.8a1 1 0 0 1-2 0c0-.4.3-.9 1-1.8zM12 1.8c.7.9 1 1.4 1 1.8a1 1 0 0 1-2 0c0-.4.3-.9 1-1.8zM17 2.8c.7.9 1 1.4 1 1.8a1 1 0 0 1-2 0c0-.4.3-.9 1-1.8z\"/>", "plane": "<path d=\"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.5c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z\"/>", "taxi": "<path d=\"M3 17v-3.5c0-.8.4-1.5 1.1-1.8L6 10l1.6-2.6A2 2 0 0 1 9.3 6.5h5.4a2 2 0 0 1 1.7.9L18 10l1.9.7c.7.3 1.1 1 1.1 1.8V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z\"/><circle cx=\"7.5\" cy=\"18\" r=\"1.8\"/><circle cx=\"16.5\" cy=\"18\" r=\"1.8\"/><rect x=\"9.5\" y=\"2.8\" width=\"5\" height=\"2.6\" rx=\".8\"/><path d=\"M12 5.4v1.1\"/>", "broom": "<path d=\"M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6\"/><circle cx=\"7\" cy=\"11.5\" r=\"1.8\"/>", "alert": "<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z\"/>", "phone": "<path d=\"M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z\"/>", "info": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 11v6M12 7.5v.5\"/>", "wallet": "<path d=\"M4 7a2 2 0 0 1 2-2h12v4M4 7v11a2 2 0 0 0 2 2h14V9H6a2 2 0 0 1-2-2zM16 14.5h.5\"/>", "check": "<path d=\"M5 12.5l4.5 4.5L19 7.5\"/>", "chev": "<path d=\"M9 6l6 6-6 6\"/>", "back": "<path d=\"M15 5l-7 7 7 7\"/>", "plus": "<path d=\"M12 5v14M5 12h14\"/>", "minus": "<path d=\"M5 12h14\"/>", "clock": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>", "card": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><path d=\"M3 10h18M7 15h3\"/>", "bank": "<path d=\"M3 10 12 4l9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18\"/>", "bill": "<path d=\"M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6\"/>", "cash": "<rect x=\"3\" y=\"6\" width=\"18\" height=\"12\" rx=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"2.5\"/>", "star": "<path d=\"M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z\"/>", "wifi": "<path d=\"M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5v.5\"/>", "chat": "<path d=\"M4 5h16v11H9l-5 4z\"/>", "x": "<path d=\"M6 6l12 12M18 6 6 18\"/>", "lock": "<rect x=\"5\" y=\"11\" width=\"14\" height=\"9\" rx=\"2\"/><path d=\"M8 11V8a4 4 0 0 1 8 0v3\"/>", "cal": "<rect x=\"4\" y=\"5\" width=\"16\" height=\"15\" rx=\"2\"/><path d=\"M4 10h16M9 3v4M15 3v4\"/>", "bag": "<path d=\"M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0\"/>"}
const FILLS = {"shirt": "<path d=\"M8.5 3.5 3 6.5l2 4 2.5-1V20.5h9V9.5l2.5 1 2-4-5.5-3a3.5 3.5 0 0 1-7 0z\"/>", "car": "<path d=\"M3 17v-3.5c0-.8.4-1.5 1.1-1.8L6 10l1.6-2.6A2 2 0 0 1 9.3 6.5h5.4a2 2 0 0 1 1.7.9L18 10l1.9.7c.7.3 1.1 1 1.1 1.8V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z\"/>", "taxi": "<path d=\"M3 17v-3.5c0-.8.4-1.5 1.1-1.8L6 10l1.6-2.6A2 2 0 0 1 9.3 6.5h5.4a2 2 0 0 1 1.7.9L18 10l1.9.7c.7.3 1.1 1 1.1 1.8V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z\"/>", "plane": "<path d=\"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.5c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z\"/>", "broom": "<path d=\"M3 15h18v4H3z\"/><path d=\"M11 9h7a3 3 0 0 1 3 3v3H11z\"/>", "alert": "<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z\"/>", "food": "<path d=\"M5 18.5a7 7 0 0 1 14 0z\"/>", "phone": "<path d=\"M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z\"/>", "info": "<circle cx=\"12\" cy=\"12\" r=\"9\"/>"}

/** Static icon markup (constants above, never user text). */
export function Icon({ n, size = 22, color = INK, w = 1.8, fill = false }) {
  const html = (fill && FILLS[n] ? `<g fill="${color}" fill-opacity=".2" stroke="none">${FILLS[n]}</g>` : '') + (PATHS[n] || '')
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: '0 0 auto' }} dangerouslySetInnerHTML={{ __html: html }} />
}

/** A coloured rounded square holding an icon. */
export function Tile({ n, bg = ACCS, color = ACC, size = 44 }) {
  return <span style={{ width: size, height: size, borderRadius: Math.round(size * 0.34), background: `linear-gradient(145deg,${bg},#fff 140%)`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}><Icon n={n} size={Math.round(size * 0.62)} color={color} w={1.7} fill={size >= 36} /></span>
}

/** Colours for each kind of service tile. */
export const KIND = {
  laundry: ['shirt', '#DCE7FD', ACC], car_wash: ['car', '#D3F1F3', '#0B7F8A'], airport_pickup: ['plane', '#E9DDF8', '#6B3FA0'], shuttle: ['plane', '#E9DDF8', '#6B3FA0'],
  taxi: ['taxi', '#FCE9B8', '#9A5B00'], ride: ['taxi', '#FCE9B8', '#9A5B00'], other: ['star', '#E9DDF8', '#6B3FA0'], housekeeping: ['broom', '#D6F0DE', GOOD], problem: ['alert', '#FBDAD6', BAD],
  food: ['food', '#DCE7FD', ACC], reception: ['phone', '#D6F0DE', GOOD], info: ['info', '#DCE7FD', ACC],
}

export const sh = {
  page: { minHeight: '100vh', background: BG, fontFamily: T.font, color: INK },
  shell: { maxWidth: 460, margin: '0 auto', padding: '0 18px 150px', boxSizing: 'border-box' },
  card: { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 20, padding: '16px 18px', marginBottom: 12, boxShadow: T.shadow },
  input: { width: '100%', minHeight: 54, border: `1.5px solid ${LINE}`, borderRadius: 14, padding: '0 16px', fontSize: 17, boxSizing: 'border-box', fontFamily: 'inherit', color: INK, background: '#fff' },
  primary: { background: ACC, color: '#fff', border: 0, borderRadius: 16, minHeight: 54, padding: '0 20px', fontWeight: 800, fontSize: 16, cursor: 'pointer', width: '100%', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, textDecoration: 'none', boxSizing: 'border-box' },
  ghost: { background: '#fff', color: INK, border: `1.5px solid ${LINE}`, borderRadius: 16, minHeight: 54, padding: '0 20px', fontWeight: 800, fontSize: 16, cursor: 'pointer', width: '100%', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, textDecoration: 'none', boxSizing: 'border-box' },
  link: { background: 'none', border: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, fontWeight: 800, minHeight: 44, padding: '0 4px', color: ACC },
}

/** A small caps label above a group. */
export function Label({ children }) {
  return <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.08em', textTransform: 'uppercase', color: MUTE, margin: '20px 4px 8px' }}>{children}</div>
}

/** Page wrapper: sand background, centred column. */
export function Screen({ children, bar }) {
  return <div style={sh.page}><div style={sh.shell}>{children}</div>{bar}</div>
}

/** Back button, small line above and a big title. `right` is an optional chip. */
export function TopBar({ title, sub, onBack, right }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 0 8px' }}>
      {onBack && <button type="button" onClick={onBack} aria-label="Back" style={{ width: 44, height: 44, borderRadius: '50%', background: '#fff', border: `1px solid ${LINE}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flex: '0 0 auto', padding: 0 }}><Icon n="back" size={20} /></button>}
      <div style={{ minWidth: 0, flex: 1 }}>
        {sub && <div style={{ fontSize: 12.5, color: MUTE, fontWeight: 600 }}>{sub}</div>}
        <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-.01em', lineHeight: 1.15 }}>{title}</div>
      </div>
      {right}
    </div>
  )
}

export function RoomChip({ children }) {
  return <span style={{ background: ACCS, color: ACC, borderRadius: 999, padding: '6px 12px', fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap' }}>{children}</span>
}

/** Sticky bottom action bar. `left` and `right` sit on the button (for example "View order" and the total). */
export function BottomBar({ label, right, onClick, enabled = true, note, secondary }) {
  return (
    <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, padding: '14px 18px 20px', background: `linear-gradient(rgba(246,243,238,0), ${BG} 30%)`, zIndex: 5 }}>
      <div style={{ maxWidth: 460, margin: '0 auto' }}>
        {note && <div style={{ fontSize: 12.5, color: MUTE, textAlign: 'center', marginBottom: 8 }}>{note}</div>}
        <button type="button" disabled={!enabled} onClick={onClick} style={{ ...sh.primary, justifyContent: right ? 'space-between' : 'center', opacity: enabled ? 1 : 0.45, cursor: enabled ? 'pointer' : 'not-allowed' }}><span>{label}</span>{right ? <span>{right}</span> : null}</button>
        {secondary}
      </div>
    </div>
  )
}

export function Chip({ on, children, onClick }) {
  return <button type="button" aria-pressed={on} onClick={onClick} style={{ padding: '10px 16px', minHeight: 44, borderRadius: 999, fontSize: 14.5, fontWeight: 800, whiteSpace: 'nowrap', cursor: 'pointer', fontFamily: 'inherit', background: on ? INK : '#fff', color: on ? '#fff' : INK, border: `1.5px solid ${on ? INK : LINE}` }}>{children}</button>
}

export function Stepper({ n, name, onMinus, onPlus, min = 0 }) {
  const b = { width: 40, height: 40, borderRadius: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <button type="button" aria-label={`Remove one ${name}`} onClick={onMinus} disabled={n <= min} style={{ ...b, border: `1.5px solid ${LINE}`, background: '#fff', opacity: n <= min ? 0.5 : 1 }}><Icon n="minus" size={18} /></button>
      <b style={{ minWidth: 18, textAlign: 'center', fontSize: 16 }} aria-live="polite">{n}</b>
      <button type="button" aria-label={`Add one ${name}`} onClick={onPlus} style={{ ...b, border: 0, background: ACC }}><Icon n="plus" size={18} color="#fff" w={2.2} /></button>
    </span>
  )
}

/** A choice shown as a rounded card with a round tick. */
export function Choice({ on, title, sub, right, icon, onClick, disabled, name }) {
  return (
    <button type="button" role="radio" aria-checked={on} name={name} disabled={disabled} onClick={onClick} style={{ width: '100%', textAlign: 'left', fontFamily: 'inherit', color: INK, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, border: on ? `2px solid ${ACC}` : `1.5px solid ${LINE}`, background: on ? ACCS : '#fff', borderRadius: 18, padding: 14, display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10, boxSizing: 'border-box' }}>
      {icon && <Tile n={icon} bg="#fff" color={on ? ACC : INK} size={38} />}
      <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block', fontSize: 15.5, fontWeight: 800 }}>{title}</span>{sub && <span style={{ display: 'block', fontSize: 13, color: MUTE, marginTop: 2, lineHeight: 1.35 }}>{sub}</span>}</span>
      {right}
      <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${on ? ACC : '#C4C9D2'}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}>{on && <span style={{ width: 11, height: 11, borderRadius: '50%', background: ACC }} />}</span>
    </button>
  )
}

/** A labelled text box. */
export function Field({ id, label, error, children, hint }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label htmlFor={id} style={{ display: 'block', fontSize: 13, fontWeight: 700, margin: '0 2px 6px', color: error ? BAD : INK }}>{label}</label>
      {children}
      {hint && <div style={{ fontSize: 12.5, color: MUTE, margin: '6px 2px 0' }}>{hint}</div>}
    </div>
  )
}

/** A coloured message box: kind is err, ok or warn. */
export function Notice({ kind = 'warn', title, children, icon }) {
  const [bg, fg, ic] = kind === 'err' ? [BADS, BAD, 'alert'] : kind === 'ok' ? [GOODS, GOOD, 'check'] : [WARNS, WARN, 'alert']
  return (
    <div role={kind === 'err' ? 'alert' : 'status'} style={{ display: 'flex', gap: 10, background: bg, color: fg, borderRadius: 14, padding: '11px 12px', margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.4 }}>
      <Icon n={icon || ic} size={18} color={fg} />
      <span>{title && <b style={{ display: 'block' }}>{title}</b>}{children}</span>
    </div>
  )
}

export function Foot({ children }) {
  return <div style={{ fontSize: 12.5, color: MUTE, textAlign: 'center', lineHeight: 1.45, padding: '14px 10px' }}>{children}</div>
}

/** Dish photo or a coloured initial, in a rounded square. */
const WASH = [['#F3E9DC', '#E8D5BC'], ['#E6EEE6', '#CFE0CF'], ['#F1E3E3', '#E6CACA'], ['#E4E9F2', '#C9D4E8']]
export function Photo({ item, size = 64, radius }) {
  const r = radius ?? Math.round(size * 0.28)
  if (item.photo) return <img src={item.photo} alt="" loading="lazy" style={{ width: size, height: size, borderRadius: r, objectFit: 'cover', flex: '0 0 auto', background: '#EEE9E0' }} />
  const n = String(item.name || '?')
  const [a, b] = WASH[n.length % 4]
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: r, background: `linear-gradient(135deg,${a},${b})`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}><Icon n="food" size={Math.round(size * 0.42)} color="rgba(20,33,61,.45)" w={1.6} /></span>
}

/** Small hook: a boolean that flips. */
export function useToggle(start = false) { const [v, set] = useState(start); return [v, () => set((x) => !x), set] }
