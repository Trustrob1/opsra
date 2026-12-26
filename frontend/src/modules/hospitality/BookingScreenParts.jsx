/**
 * frontend/src/modules/hospitality/BookingScreenParts.jsx
 * LEDGER-4 — the pieces of the full-screen booking: the box a form opens in, the More menu, and the guest, stay and history cards.
 */
import { roomLabel } from './roomName'
import { isHours, hoursText, timeRange, dayText } from './shortStayLogic'
import { useEffect, useRef } from 'react'
import { X, ChevronRight, ArrowRight, Phone, Mail, MessageCircle, Users, BedDouble, CalendarPlus } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnG, btnP, nairaShort } from '../inventory/stockUi'
import { toNaira } from '../../services/hospitality.service'
import { whatsappNumber } from './payLinks'
import { timeline } from './history'
import Ic from './BtnIcon'

const money = (k) => nairaShort(toNaira(k))
const TINT = { info: ['#E7EEFD', '#1F4FB0'], money: ['#E8F6EE', '#136B3A'], warn: ['#FFF4DC', '#7A5300'], bad: ['#FCEEEC', '#9B1C1C'], plain: ['#EEF0F4', '#5B6270'] }
const h2 = { margin: '0 0 10px', fontSize: 15, color: ds.dark }

/** A form in the middle of the screen (from the bottom on a phone). It closes only on its own buttons or Escape, so typing is not lost. */
export function Dialog({ title, subtitle, onClose, phone, children, width = 520, full = false, locked = false }) {
  const ref = useRef(null)
  useEffect(() => { const before = document.activeElement; ref.current?.focus(); return () => before?.focus?.() }, [])
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 1, background: 'rgba(15,27,45,.45)', display: 'flex', alignItems: phone ? 'flex-end' : 'center', justifyContent: 'center', padding: phone ? 0 : 20 }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
        style={{ background: '#fff', width: '100%', maxWidth: phone || full ? 'none' : width, maxHeight: phone ? '92dvh' : full ? '100%' : '90vh', overflowY: 'auto', ...(full && !phone ? { height: '100%', display: 'flex', flexDirection: 'column' } : null), boxSizing: 'border-box', borderRadius: phone ? '18px 18px 0 0' : 14, padding: phone ? '14px 14px 18px' : 20, boxShadow: '0 14px 34px rgba(11,27,43,.18)', outline: 'none' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 14 }}>
          <div><h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{title}</h2>{subtitle && <div style={{ fontSize: 13.5, color: ds.gray, marginTop: 2 }}>{subtitle}</div>}</div>
          {!locked && <button type="button" style={{ ...btnG, minWidth: 44, minHeight: 44, padding: 0 }} aria-label="Close" onClick={onClose}><X size={18} /></button>}
        </div>
        {children}
      </div>
    </div>)
}

function MenuItem({ item, onPick }) {
  const [bg, fg] = TINT[item.danger ? 'bad' : 'info']
  return (
    <button type="button" onClick={() => onPick(item)} style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', boxSizing: 'border-box', textAlign: 'left', background: '#fff', border: 0, borderRadius: 10, minHeight: 58, padding: '8px 10px', fontFamily: ds.fontDm, cursor: 'pointer' }}>
      <span style={{ width: 38, height: 38, borderRadius: 10, background: bg, color: fg, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Ic n={item.icon} size={18} /></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 14.5, fontWeight: 700, color: item.danger ? '#9B1C1C' : ds.dark }}>{item.title}</span>
        {item.sub && <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{item.sub}</span>}
      </span>
      <ChevronRight size={16} color="#8A92A3" aria-hidden="true" style={{ flex: 'none' }} />
    </button>)
}

/** The other actions: a drop-down under the More button, or a sheet from the bottom on a phone. items carry group 'change' or 'end'. */
export function MoreMenu({ items, phone, name, onClose }) {
  const ref = useRef(null)
  useEffect(() => { const before = document.activeElement; ref.current?.querySelector('button')?.focus(); return () => before?.focus?.() }, [])
  const pick = (item) => { onClose(); item.run() }
  const group = (key, label) => {
    const list = items.filter((x) => x.group === key)
    return list.length > 0 && (<><div style={{ fontSize: 12, fontWeight: 700, color: ds.gray, padding: '8px 10px 4px' }}>{label}</div>{list.map((x) => <MenuItem key={x.key} item={x} onPick={pick} />)}</>)
  }
  const body = <>{group('change', 'CHANGE THE BOOKING')}{items.some((x) => x.group === 'end') && <div style={{ height: 1, background: ds.border, margin: '8px 0' }} />}{group('end', 'END THE BOOKING')}</>
  const keys = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 1, background: phone ? 'rgba(15,27,45,.45)' : 'transparent' }} />
      <div ref={ref} role="dialog" aria-label="More actions" onKeyDown={keys}
        style={phone
          ? { position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: ds.z.modal + 2, background: '#fff', borderRadius: '18px 18px 0 0', padding: '10px 12px 18px', maxHeight: '90dvh', overflowY: 'auto' }
          : { position: 'absolute', right: 0, top: 'calc(100% + 6px)', width: 320, zIndex: ds.z.modal + 2, ...card, padding: 8, boxShadow: '0 14px 34px rgba(11,27,43,.18)', maxHeight: '80vh', overflowY: 'auto' }}>
        {phone && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 2px 4px 10px' }}>
            <h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>More for {name}</h2>
            <button type="button" style={{ ...btnG, minWidth: 44, minHeight: 44, padding: 0 }} aria-label="Close" onClick={onClose}><X size={18} /></button>
          </div>)}
        {body}
      </div>
    </>)
}

const contactBtn = { flex: 1, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, background: '#F3F6FD', border: '1px solid #D9E3FA', borderRadius: 9, color: '#1F4FB0', fontSize: 13.5, fontWeight: 700, textDecoration: 'none', fontFamily: ds.fontDm }
const contactLine = { display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, padding: '3px 0', color: ds.dark, overflowWrap: 'anywhere' }

export function GuestCard({ r, onOpenGroup, onRebook }) {
  const wa = r.guest_phone ? whatsappNumber(r.guest_phone) : ''
  return (
    <section style={card} aria-label="Guest">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span aria-hidden="true" style={{ width: 46, height: 46, borderRadius: '50%', background: '#E7EEFD', color: '#1F4FB0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 19, fontWeight: 800, flex: 'none' }}>{String(r.guest_name || '?').trim().charAt(0).toUpperCase()}</span>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>{r.guest_name}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: ds.gray }}><Users size={14} aria-hidden="true" />{r.adults} adult{r.adults === 1 ? '' : 's'}{r.children ? `, ${r.children} child${r.children === 1 ? '' : 'ren'}` : ''}</div>
        </div>
      </div>
      {(r.guest_phone || r.guest_email) && (<>
        <div style={{ margin: '12px 0 10px' }}>
          {r.guest_phone && <div style={contactLine}><Phone size={16} color={ds.gray} aria-hidden="true" />{r.guest_phone}</div>}
          {r.guest_email && <div style={contactLine}><Mail size={16} color={ds.gray} aria-hidden="true" />{r.guest_email}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {r.guest_phone && <a style={contactBtn} href={`tel:${String(r.guest_phone).replace(/[^\d+]/g, '')}`}><Phone size={16} aria-hidden="true" />Call</a>}
          {wa.length >= 8 && <a style={contactBtn} href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" />WhatsApp</a>}
          {r.guest_email && <a style={contactBtn} href={`mailto:${r.guest_email}`}><Mail size={16} aria-hidden="true" />Email</a>}
        </div>
      </>)}
      {r.guest_id_type && <div style={{ color: ds.gray, fontSize: 14, marginTop: 10 }}>ID: {r.guest_id_type} {r.guest_id_number}</div>}
      {r.notes && <div style={{ color: ds.dark, fontSize: 14, marginTop: 10, background: '#F6F7FA', borderRadius: 8, padding: '8px 10px' }}>{r.notes}</div>}
      {r.group_id && onOpenGroup && <button type="button" style={{ ...btnG, marginTop: 10, minHeight: 44, width: '100%' }} onClick={() => onOpenGroup(r.group_id, r.property_id)}><Ic n="group" />Group booking · see all rooms</button>}
      {onRebook && <button type="button" style={{ ...btnP, marginTop: 10, minHeight: 44, width: '100%', justifyContent: 'center' }} onClick={() => onRebook(r)}><CalendarPlus size={16} aria-hidden="true" />Book again</button>}
    </section>)
}

function DateBox({ label, iso, tint }) {
  const d = new Date(`${iso}T12:00:00`)
  const [bg, line, fg] = tint
  return (
    <div style={{ flex: 1, minWidth: 0, background: bg, border: `1px solid ${line}`, borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ fontSize: 12, color: fg, fontWeight: 800, whiteSpace: 'nowrap' }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.3, color: ds.dark, whiteSpace: 'nowrap' }}>{d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</div>
      <div style={{ fontSize: 12.5, color: ds.gray }}>{d.toLocaleDateString('en-GB', { weekday: 'long' })}</div>
    </div>)
}

function ShortStayTimes({ r }) {
  const over = Number(r.stay_plan?.over_kobo || 0)
  return (
    <div style={{ background: '#E7EEFD', border: '1px solid #C7D6F8', borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ fontSize: 12, color: '#1F4FB0', fontWeight: 800 }}>SHORT STAY · {hoursText(r).toUpperCase()}</div>
      <div style={{ fontSize: 20, fontWeight: 800, color: ds.dark }}>{timeRange(r)}</div>
      <div style={{ fontSize: 12.5, color: ds.gray }}>{dayText(r.start_at)}{r.stay_plan?.name ? ` · ${r.stay_plan.name}` : ''}{over > 0 ? ` · includes ${money(over)} extra time` : ''}</div>
    </div>)
}

export function StayCard({ r }) {
  return (
    <section style={card} aria-label="Stay">
      <h2 style={h2}>Stay</h2>
      {isHours(r) ? <ShortStayTimes r={r} /> : <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <DateBox label="CHECK IN" iso={r.check_in} tint={['#E8F6EE', '#C4E6D2', '#136B3A']} />
        <span style={{ fontSize: 12, fontWeight: 700, color: ds.gray, border: `1px solid ${ds.border}`, borderRadius: 999, padding: '3px 8px', whiteSpace: 'nowrap' }}>{r.nights} night{r.nights === 1 ? '' : 's'}</span>
        {r.open_ended ? <div style={{ flex: 1, minWidth: 0, background: '#E7EEFD', border: '1px solid #C7D6F8', borderRadius: 10, padding: '10px 12px' }}><div style={{ fontSize: 12, color: '#1F4FB0', fontWeight: 800 }}>CHECK OUT</div><div style={{ fontSize: 16, fontWeight: 800, color: ds.dark }}>No end date</div><div style={{ fontSize: 12.5, color: ds.gray }}>Long stay</div></div>
          : <DateBox label="CHECK OUT" iso={r.check_out} tint={['#FCEEEC', '#F3D0CB', '#9B2C1F']} />}
      </div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
        <span style={{ width: 36, height: 36, borderRadius: 9, background: '#E7EEFD', color: '#1F4FB0', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><BedDouble size={18} aria-hidden="true" /></span>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 15, fontWeight: 800, color: ds.dark }}>{roomLabel(r.unit_number)}</div><div style={{ fontSize: 12.5, color: ds.gray }}>{r.type_name}</div></div>
        <div style={{ textAlign: 'right' }}><div style={{ fontSize: 15, fontWeight: 800, color: ds.dark }}>{money(r.total_kobo)}</div><div style={{ fontSize: 12.5, color: ds.gray }}>room total</div></div>
      </div>
      {r.deposit_due_kobo > 0 && <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>Deposit due {money(r.deposit_due_kobo)}</div>}
    </section>)
}

const tag = (on) => ({ border: `1px solid ${on ? '#C7D6F8' : ds.border}`, background: on ? '#F3F6FD' : '#fff', borderRadius: 6, padding: '1px 8px', fontSize: 12.5, fontWeight: 700, color: ds.dark })

export function HistoryCard({ events }) {
  const groups = timeline(events, money)
  return (
    <section style={card} aria-label="History">
      <h2 style={h2}>History</h2>
      {!groups.length && <div style={{ fontSize: 14, color: ds.gray }}>Nothing yet.</div>}
      {groups.map((g, gi) => (
        <div key={`${g.day}-${gi}`} style={{ marginTop: gi ? 14 : 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: ds.gray, textTransform: 'uppercase', paddingBottom: 8 }}>{g.day}</div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {g.items.map((x, i) => {
              const last = i === g.items.length - 1
              const [bg, fg] = TINT[x.tone]
              return (
                <li key={x.id} style={{ display: 'flex', gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <span style={{ width: 32, height: 32, borderRadius: '50%', background: bg, color: fg, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Ic n={x.icon} size={15} /></span>
                    {!last && <span style={{ flex: 1, width: 2, background: ds.border, margin: '3px 0' }} />}
                  </div>
                  <div style={{ paddingBottom: last ? 0 : 14, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: ds.dark, lineHeight: 1.3 }}>{x.title}</div>
                    <div style={{ fontSize: 12.5, color: ds.gray }}>{x.meta}</div>
                    {x.change && <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 5 }}><span style={tag(false)}>{x.change[0]}</span><ArrowRight size={14} color={ds.gray} aria-label="to" /><span style={tag(true)}>{x.change[1]}</span></div>}
                  </div>
                </li>)
            })}
          </ul>
        </div>))}
    </section>)
}
