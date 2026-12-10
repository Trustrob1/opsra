/** ACCOUNTS-1 — pieces shared by the Accounts screens: status pill, side panel, field, message boxes. */
import { useEffect } from 'react'
import { X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { lab } from '../invoices/invoiceUi'

export const OWED = '#C0392B'
const PILL = {
  waiting: ['Waiting', '#FFF3E0', '#9A4D00'], to_pay: ['To pay', '#E4EDFD', '#1B4FB8'], paid: ['Paid', '#E8F8EE', '#136C33'],
  rejected: ['Rejected', '#FDECEC', '#B42318'], cancelled: ['Cancelled', '#EEF0F4', '#5B6270'],
}
export function Pill({ state }) {
  const [text, bg, color] = PILL[state] || PILL.cancelled
  return <span style={{ display: 'inline-block', background: bg, color, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>
}

export function Panel({ title, onClose, footer, children, isMobile }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: ds.z.modal }} />
      <section role="dialog" aria-modal="true" aria-label={title}
        style={{ position: 'fixed', top: 0, bottom: 0, right: 0, width: isMobile ? '100%' : 460, background: '#fff', zIndex: ds.z.modal + 1,
          display: 'flex', flexDirection: 'column', boxShadow: '-12px 0 40px rgba(0,0,0,.18)', fontFamily: ds.fontDm, color: ds.dark }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px 10px 20px', borderBottom: `1px solid ${ds.border}` }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} style={{ width: 44, height: 44, border: 0, background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><X size={20} /></button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>{children}</div>
        {footer && <div style={{ display: 'flex', gap: 10, padding: '14px 20px calc(14px + env(safe-area-inset-bottom))', borderTop: `1px solid ${ds.border}`, flexWrap: 'wrap' }}>{footer}</div>}
      </section>
    </>
  )
}

export const Field = ({ label, children }) => <label style={{ display: 'block', minWidth: 0 }}><span style={lab}>{label}</span>{children}</label>

export const ErrorBox = ({ children }) => (children
  ? <div role="alert" style={{ background: '#FFF5F5', border: '1px solid #F5C2C2', color: '#9B2C2C', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{children}</div>
  : null)

export const Note = ({ icon: Icon, children }) => (
  <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start', background: '#FFF8EC', border: '1px solid #F5DFB3', borderRadius: 10, padding: '10px 12px', fontSize: 13.5, fontWeight: 600, color: '#7A4A00' }}>
    {Icon && <Icon size={17} style={{ flex: 'none' }} />}<span>{children}</span>
  </div>
)

export function Choices({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label}>
      <span style={lab}>{label}</span>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {options.map((o) => {
          const on = value === o.key
          return (
            <button key={o.key || 'none'} type="button" aria-pressed={on} onClick={() => onChange(o.key)}
              style={{ minHeight: 40, padding: '0 12px', borderRadius: 999, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, cursor: 'pointer' }}>
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
