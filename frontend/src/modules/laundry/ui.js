/** The laundry screens' look: teal and curved edges, as approved in the mock-ups. */
export const INK = '#0D2422'
export const TEAL = '#0B7D72'
export const TEAL_DARK = '#0A4F4A'
export const SOFT = '#E2F5F2'
export const LINE = '#DCEBE8'
export const MUTED = '#4C6562'

export const page = (isMobile) => ({ padding: isMobile ? 14 : 28, maxWidth: 980, margin: '0 auto', color: INK, accentColor: TEAL })
export const card = { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 20, padding: 18, marginBottom: 16, boxShadow: '0 6px 18px rgba(13, 30, 50, 0.06)' }
export const h1 = { margin: '0 0 4px', fontSize: 22, fontWeight: 700 }
export const h2 = { margin: '0 0 10px', fontSize: 16, fontWeight: 700 }
export const sub = { margin: '0 0 18px', fontSize: 14, color: MUTED, lineHeight: 1.5 }
export const label = { display: 'block', fontSize: 12.5, fontWeight: 600, color: MUTED, marginBottom: 4 }
export const input = { width: '100%', boxSizing: 'border-box', minHeight: 40, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 12, fontSize: 14, color: INK, background: '#fff', fontFamily: 'inherit' }
export const primary = { minHeight: 48, padding: '0 28px', border: 0, borderRadius: 999, background: TEAL, color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }
export const ghost = { minHeight: 40, padding: '0 14px', border: `1px solid ${TEAL}`, borderRadius: 999, background: '#fff', color: TEAL_DARK, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6 }
export const iconBtn = { ...ghost, width: 40, padding: 0, justifyContent: 'center', border: `1px solid ${LINE}` }
export const note = (ok) => ({ padding: '12px 14px', borderRadius: 14, fontSize: 14, marginBottom: 14, background: ok ? SOFT : '#FDECEC', color: ok ? TEAL_DARK : '#7A1F1F', border: `1px solid ${ok ? '#C9F5EA' : '#F5C2C2'}` })

/** An amount box keeps what was typed; '' means empty. */
export const asText = (v) => (v === null || v === undefined ? '' : String(v))
