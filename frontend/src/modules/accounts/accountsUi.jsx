/** ACCOUNTS-1 — pieces shared by the Accounts screens: status pill, side panel, field, message boxes. */
import { useEffect, useState } from 'react'
import { Camera, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, lab, btnG, disabled } from '../invoices/invoiceUi'
import { uploadReceipt, expError } from '../../services/expenses.service'
import { pageText } from './accountsMoney'

export const OWED = '#C0392B'
const PILL = {
  waiting: ['Waiting', '#FFF3E0', '#9A4D00'], to_pay: ['To pay', '#E4EDFD', '#1B4FB8'], paid: ['Paid', '#E8F8EE', '#136C33'],
  rejected: ['Rejected', '#FDECEC', '#B42318'], cancelled: ['Cancelled', '#EEF0F4', '#5B6270'],
  unpaid: ['Unpaid', '#E4EDFD', '#1B4FB8'], part_paid: ['Part paid', '#FFF3E0', '#9A4D00'], overdue: ['Overdue', '#FDECEC', '#B42318'],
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

export function Stat({ label, value, sub, color, small }) {
  return (
    <div style={{ ...card, padding: '12px 16px', minWidth: 0 }}>
      <div style={{ fontSize: 13, color: ds.gray, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: small ? 19 : 22, fontWeight: 800, color: color || ds.dark, marginTop: 2 }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: ds.gray }}>{sub}</div>}
    </div>
  )
}

export function Pager({ offset, size, total, onPage }) {
  if (!total) return null
  const step = (to, off, label, icon) => <button type="button" aria-label={label} disabled={off} onClick={() => onPage(to)} style={disabled({ ...btnG, minHeight: 34 }, off)}>{icon}</button>
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 14px', fontSize: 13, color: ds.gray }}>
      <span>{pageText(offset, size, total)}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {step(Math.max(0, offset - size), offset === 0, 'Previous page', <ChevronLeft size={16} />)}
        Page {Math.floor(offset / size) + 1} of {Math.max(1, Math.ceil(total / size))}
        {step(offset + size, offset + size >= total, 'Next page', <ChevronRight size={16} />)}
      </span>
    </div>
  )
}

export function Chips({ label, options, value, onPick, counts, full }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 2, flex: full ? '1 1 100%' : 1, minWidth: 0, overflowX: 'auto' }}>
      {options.map(([id, text]) => (
        <button key={id || 'all'} type="button" aria-pressed={value === id} onClick={() => onPick(id)}
          style={{ minHeight: 34, padding: '0 10px', border: 0, borderRadius: 8, background: value === id ? ds.mint : 'transparent', color: value === id ? ds.tealDark : ds.gray, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer' }}>
          {text} <span style={{ fontWeight: 600 }}>{counts?.[id] ?? ''}</span>
        </button>
      ))}
    </div>
  )
}

/** Take or choose a photo; `onChange` gets the stored path ('' when removed). */
export function PhotoPick({ label, onChange, onBusy, onError }) {
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const pick = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true); onBusy?.(true); onError('')
    uploadReceipt(file).then((r) => { onChange(r.path); setPreview(URL.createObjectURL(file)) })
      .catch((x) => onError(expError(x, 'Could not save the photo. Please try again.'))).finally(() => { setBusy(false); onBusy?.(false) })
  }
  if (preview) {
    return (
      <div style={{ position: 'relative', flex: 'none' }}>
        <img src={preview} alt="" style={{ width: '100%', maxHeight: 180, objectFit: 'contain', borderRadius: 10, border: `1px solid ${ds.border}`, background: ds.light }} />
        <button type="button" aria-label="Remove photo" onClick={() => { setPreview(''); onChange('') }} style={{ ...btnG, position: 'absolute', top: 8, right: 8, minHeight: 36, padding: '0 8px' }}><X size={16} /></button>
      </div>
    )
  }
  return (
    <label style={{ minHeight: 56, flex: 'none', border: '1.5px dashed #B9C2D0', borderRadius: 10, background: '#FAFBFC', fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer' }}>
      <Camera size={18} color={ds.teal} />{busy ? 'Saving the photo…' : label}
      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} disabled={busy} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />
    </label>
  )
}
