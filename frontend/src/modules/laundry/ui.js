/** LAUNDRY-1: the laundry screens' look - square edges and dark blue, as approved in the mock-ups. */
export const NAVY = '#101C52'
export const BLUE = '#1F3BD1'
export const LINE = '#D9DEEC'
export const MUTED = '#545B75'

export const page = (isMobile) => ({ padding: isMobile ? 14 : 28, maxWidth: 980, margin: '0 auto', color: NAVY })
export const card = { background: '#fff', border: `1px solid ${LINE}`, padding: 16, marginBottom: 16 }
export const h1 = { margin: '0 0 4px', fontSize: 22, fontWeight: 700 }
export const h2 = { margin: '0 0 10px', fontSize: 16, fontWeight: 700 }
export const sub = { margin: '0 0 18px', fontSize: 14, color: MUTED, lineHeight: 1.5 }
export const label = { display: 'block', fontSize: 12.5, fontWeight: 600, color: MUTED, marginBottom: 4 }
export const input = { width: '100%', boxSizing: 'border-box', minHeight: 40, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 0, fontSize: 14, color: NAVY, background: '#fff', fontFamily: 'inherit' }
export const primary = { minHeight: 46, padding: '0 26px', border: 0, borderRadius: 0, background: BLUE, color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }
export const ghost = { minHeight: 40, padding: '0 14px', border: `1px solid ${NAVY}`, borderRadius: 0, background: '#fff', color: NAVY, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6 }
export const iconBtn = { ...ghost, width: 40, padding: 0, justifyContent: 'center', borderColor: LINE }
export const note = (ok) => ({ padding: '10px 12px', fontSize: 14, marginBottom: 14, background: ok ? '#E3FAF6' : '#FDECEC', color: ok ? '#0B5D50' : '#7A1F1F', border: `1px solid ${ok ? '#8FF0E0' : '#F5C2C2'}` })

/** An amount box keeps what was typed; '' means empty. */
export const asText = (v) => (v === null || v === undefined ? '' : String(v))
