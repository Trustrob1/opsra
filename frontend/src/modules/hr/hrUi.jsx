/** HR-1 — pieces shared by the HR screens (built on the Accounts pieces so both look the same). */
import { ds } from '../../utils/ds'
import { card } from '../invoices/invoiceUi'
import { initials } from './hrLogic'

const TONE = { bad: ['#FDECEC', '#B42318'], ok: ['#E8F8EE', '#136C33'], warn: ['#FFF3E0', '#9A4D00'], off: ['#EEF0F4', '#5B6270'] }
export function Tag({ tone = 'off', children }) {
  const [bg, color] = TONE[tone] || TONE.off
  return <span style={{ display: 'inline-block', background: bg, color, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{children}</span>
}

const SKIN = [['#E4EDFD', '#1B4FB8'], ['#E8F8EE', '#136C33'], ['#FFF3E0', '#9A4D00'], ['#F3E8FD', '#6B21A8']]
export function Face({ name, size = 34 }) {
  const [bg, color] = SKIN[(String(name || '').charCodeAt(0) || 0) % SKIN.length]
  return <span aria-hidden="true" style={{ width: size, height: size, flex: 'none', borderRadius: '50%', background: bg, color, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: size * 0.36 }}>{initials(name)}</span>
}

export function Section({ title, action, children, hint }) {
  return (
    <section style={{ ...card, padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', padding: '10px 16px', borderBottom: `1px solid ${ds.border}`, background: '#FAFBFC', minHeight: 36 }}>
        <h2 style={{ margin: 0, fontSize: 14.5 }}>{title}</h2>
        {hint && <span style={{ fontSize: 12.5, color: ds.gray, fontWeight: 600 }}>{hint}</span>}
        {action}
      </div>
      {children}
    </section>
  )
}

export const Row = ({ children, wrap }) => <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: wrap ? 'wrap' : 'nowrap', padding: '9px 16px', borderBottom: '1px solid #EEF0F4', fontSize: 13.5, minHeight: 24 }}>{children}</div>

export const Fact = ({ label, value }) => <Row><span style={{ color: ds.gray }}>{label}</span><b style={{ textAlign: 'right', minWidth: 0, overflowWrap: 'anywhere' }}>{value || '—'}</b></Row>

export const Empty = ({ children }) => <div style={{ padding: '14px 16px', color: ds.gray, fontSize: 13.5 }}>{children}</div>

export const Stat = ({ label, value, sub, warn }) => (
  <div style={{ border: `1px solid ${ds.border}`, background: '#fff', borderRadius: 12, padding: '10px 14px', minWidth: 0 }}>
    <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 600 }}>{label}</div>
    <div style={{ fontSize: 22, fontWeight: 800, color: warn ? '#9A4D00' : ds.dark }}>{value}</div>
    {sub && <div style={{ fontSize: 12.5, color: ds.gray }}>{sub}</div>}
  </div>
)
