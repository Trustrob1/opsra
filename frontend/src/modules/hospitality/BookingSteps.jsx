/**
 * frontend/src/modules/hospitality/BookingSteps.jsx
 * BOOKING-FLOW-2 — the six screens of the guided New booking. Each one asks a single question and gets its data from `b`,
 * the form's state bundle built in BookingForm.jsx.
 *   1 Dates  2 Rooms needed (one or several)  3 Choose rooms (type, then the actual room number)  4 Guests
 *   5 Payment (who pays, discount, deposit)  6 Review and save
 */
import { roomLabel } from './roomName'
import { PayWay } from './CautionUi'   // CAUTION-1
import { choice } from './RefundParts'
import IdTypeSelect from './IdTypeSelect'
import Loading from '../../components/Loading'
import { useState } from 'react'
import { Plus, BedDouble, BedSingle, Sparkles, Check, X } from 'lucide-react'
import ViaIcon from './ViaIcon'
import { ds } from '../../utils/ds'
import { lab, inp, btnG, nairaShort } from '../inventory/stockUi'
import { toNaira, addDays, niceDay } from '../../services/hospitality.service'
import { Counter, Seg, Guide, StepCard, NavBar, quick, note, GREEN } from './bookingFlowUi'
import { VIA, contactProblem } from './payLinks'
import Ic from './BtnIcon'

export const money = (kobo) => nairaShort(toNaira(kobo))
export const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, alignItems: 'start' }
export const SOURCES = [['walk_in', 'Walk-in'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp'], ['staff', 'Other (booked by staff)']]
export const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]
export const bad = { borderColor: '#C53030' }
export const sec = { fontWeight: 700, fontSize: 17, color: ds.dark, margin: '0 0 12px' }

function Big({ on, icon: Icon, title, text, onClick, children }) {
  return (
    <div role="button" tabIndex={0} aria-pressed={on} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }}
      style={{ flex: '1 1 260px', minWidth: 0, border: `2px solid ${on ? ds.teal : ds.border}`, background: on ? '#F7F9FE' : '#fff', borderRadius: 16, padding: 20, cursor: 'pointer', display: 'grid', gap: 10, alignContent: 'start' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ width: 46, height: 46, borderRadius: 12, background: on ? ds.teal : '#E8EEFD', color: on ? '#fff' : ds.tealDark, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Icon size={24} aria-hidden="true" /></span>
        <span style={{ fontSize: 19, fontWeight: 700, color: ds.dark }}>{title}</span>
      </div>
      <div style={{ fontSize: 15, color: '#2B3647' }}>{text}</div>
      {children}
    </div>)
}

// ------------------------------------------------------------------ 1 Dates
export function StepDates({ b }) {
  const free = b.av ? b.av.types.reduce((s, t) => s + t.units.length, 0) : 0
  const sold = b.av ? b.av.types.filter((t) => t.units.length === 0).map((t) => t.name) : []
  return (
    <StepCard label="Dates">
      <Guide n={1} title="When is the guest staying?" text="Choose the check-in date and how many nights. We then show only the rooms that are free for these dates." />
      <div style={grid}>
        <div><label style={lab} htmlFor="bk-ci">Check-in</label>
          <input id="bk-ci" style={inp} type="date" min={b.today} value={b.ci} onChange={(e) => { if (e.target.value) b.setDates(e.target.value, addDays(e.target.value, b.nights)) }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button type="button" style={quick(b.ci === b.today)} onClick={() => b.setDates(b.today, addDays(b.today, b.nights))}><Ic n="dates" />Today</button>
            <button type="button" style={quick(b.ci === addDays(b.today, 1))} onClick={() => b.setDates(addDays(b.today, 1), addDays(b.today, 1 + b.nights))}><Ic n="dates" />Tomorrow</button>
          </div></div>
        <div><span style={lab}>Nights</span><Counter value={b.nights} min={1} max={90} label="nights" onChange={(n) => b.setDates(b.ci, addDays(b.ci, n))} />
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 10 }}>Most guests stay 1 to 3 nights</div></div>
        <div><label style={lab} htmlFor="bk-co">Check-out</label>
          <input id="bk-co" style={inp} type="date" min={addDays(b.ci, 1)} value={b.co} onChange={(e) => { if (e.target.value) b.setDates(b.ci, e.target.value) }} />
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 10 }}>Moves when you change the nights.</div></div>
      </div>
      <div style={{ marginTop: 22, display: 'flex', alignItems: 'center', gap: 12, background: ds.light, borderRadius: 12, padding: '14px 16px', flexWrap: 'wrap' }} role="status">
        {!b.av && <span style={{ color: ds.gray }}>Checking which rooms are free…</span>}
        {b.av && (<>
          <span style={{ fontSize: 13, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: free ? '#DDF3E6' : '#FBE4E4', color: free ? GREEN : '#8A1C1C' }}>{free} room{free === 1 ? '' : 's'} free</span>
          <span style={{ color: '#2B3647', fontSize: 15 }}>for {niceDay(b.ci)} to {niceDay(b.co)}.{sold.length ? ` ${sold.join(', ')} ${sold.length === 1 ? 'is' : 'are'} sold out.` : ''}{!free ? ' Try other dates.' : ''}</span></>)}
      </div>
      <NavBar sticky={b.mobile} totalText={b.totalText} canNext={b.canNext[0]} why={b.why[0]} nextLabel="Next: How many rooms?" onNext={b.next} />
    </StepCard>)
}

// ------------------------------------------------------------------ 2 One room or several
export function StepWho({ b }) {
  const lowerTo = (n) => {
    const lost = n < b.count ? b.slots.slice(n).filter((x) => x.unitId || x.guest_name.trim() || x.contact.trim()) : []
    if (lost.length) setLower({ n, lost }); else { setLower(null); b.setCount(n) }
  }
  const [lower, setLower] = useState(null)          // a lower room count waiting for the front desk to confirm it
  const many = b.mode === 'many'
  return (
    <StepCard label="Rooms needed">
      <Guide n={2} title="How many rooms does the guest need?" text="A booking for several rooms stays together: one bill, one payment, and each room can have its own guest." />
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <Big on={!many} icon={BedSingle} title="One room" text="One guest, a couple or one family sharing a room." onClick={() => b.setMode('one')} />
        <Big on={many} icon={BedDouble} title="Several rooms" text="A company, a group or a family booking rooms together. One bill and one payment, each room can have its own guest." onClick={() => b.setMode('many')}>
          {many && (
            <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 14, display: 'grid', gap: 14 }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <span style={{ ...lab, margin: 0 }}>How many rooms</span><Counter value={b.count} min={2} max={10} label="rooms" onChange={lowerTo} /></div>
              {lower && (
                <div role="alert" style={note('warn')}>
                  <strong>Remove {lower.lost.length === 1 ? 'a room you already filled in' : `${lower.lost.length} rooms you already filled in`}?</strong>
                  <div style={{ margin: '4px 0 8px' }}>Going down to {lower.n} rooms removes {lower.lost.map((x) => { const u = b.unitOf(x); return `${u ? `room ${u.number}` : 'a room'}${x.guest_name.trim() ? ` (${x.guest_name.trim()})` : ''}` }).join(', ')}.</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" style={quick(false)} onClick={() => { b.setCount(lower.n); setLower(null) }}>Yes, remove {lower.lost.length === 1 ? 'it' : 'them'}</button>
                    <button type="button" style={quick(true)} onClick={() => setLower(null)}>Keep {b.count} rooms</button>
                  </div>
                </div>)}
              <div><label style={lab} htmlFor="gs-c">Company or group name (optional)</label>
                <input id="gs-c" style={inp} maxLength={120} value={b.guest.company} onChange={(e) => b.setG('company', e.target.value)} /></div>
            </div>)}
        </Big>
      </div>
      <NavBar sticky={b.mobile} totalText={b.totalText} onBack={b.back} backLabel="Back to dates" canNext={b.canNext[1]} why={b.why[1]} nextLabel="Next: Choose the rooms" onNext={b.next} />
    </StepCard>)
}

// ------------------------------------------------------------------ 3 Choose each room
function RoomNumberPicker({ b, slot, t }) {
  const blocked = b.taken(slot.id)
  const units = t.units.filter((x) => !blocked.has(x.id))
  return (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: '14px 16px', background: '#FBFCFE' }}>
      {units.length === 0 && <div style={{ color: ds.gray }}>Every free {t.name} room is already in this booking. Choose another type.</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {units.map((x) => {
          const on = slot.unitId === x.id, soon = x.state === 'soon'
          return (
            <button key={x.id} type="button" aria-pressed={on} onClick={() => b.pickUnit(slot.id, x.id)} title={soon ? `${x.why}, about ${timeOf(x.ready_at)}` : 'Ready now'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minHeight: 44, padding: '0 14px', borderRadius: 10, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, fontWeight: 700,
                border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.teal : '#fff', color: on ? '#fff' : ds.dark }}>
              <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', flex: 'none', background: soon ? '#E0A100' : '#27AE60', boxShadow: on ? '0 0 0 2px #fff' : 'none' }} />
              {x.number}<small style={{ fontSize: 12, fontWeight: 600, color: on ? '#DCE6FF' : ds.gray }}>{soon ? `ready about ${timeOf(x.ready_at)}` : 'Ready'}</small>
            </button>)
        })}
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 12, color: ds.gray, fontSize: 13.5 }}>
        <span><span aria-hidden="true" style={{ display: 'inline-block', width: 9, height: 9, borderRadius: '50%', background: '#27AE60' }} /> Ready now</span>
        <span><span aria-hidden="true" style={{ display: 'inline-block', width: 9, height: 9, borderRadius: '50%', background: '#E0A100' }} /> Not ready yet. You can still book it and check in later.</span>
      </div>
    </div>)
}

export function StepRooms({ b }) {
  const av = b.av
  const open = b.openSlot
  return (
    <StepCard label="Choose rooms">
      <Guide n={3} title={b.mode === 'many' ? 'Choose each room' : 'Choose the room'}
        text={`Pick a type, then tap the room number the guest will have. Only rooms that are free for ${niceDay(b.ci)} to ${niceDay(b.co)} are shown.`} />
      {b.cleared && !b.slots.some((x) => x.unitId) && <div role="status" style={note('warn')}>You changed the dates, so the rooms you picked before were cleared. Rooms free on the new dates may be different. Choose them again.</div>}
      {!av && <p style={{ color: ds.gray }}><Loading icon="hotel" text="Checking the rooms…" /></p>}
      {av && av.types.length === 0 && <p style={{ color: ds.gray }}>No room types yet. Add some under Home › Setup › Rooms and prices.</p>}
      {av && (
        <div style={{ display: 'grid', gap: 12 }}>
          {b.slots.map((s, i) => {
            const t = b.typeOf(s), u = b.unitOf(s)
            const done = !!(t && u)
            const isOpen = open === s.id
            return (
              <div key={s.id} style={{ border: `1.5px solid ${isOpen ? ds.teal : ds.border}`, borderRadius: 14, background: '#fff', boxShadow: isOpen ? '0 0 0 3px #E8EEFD' : 'none', padding: isOpen ? '18px 18px 20px' : '14px 18px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                  <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: '50%', flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, background: done && !isOpen ? GREEN : isOpen ? ds.teal : '#E3E7EE', color: done || isOpen ? '#fff' : '#4A5568' }}>
                    {done && !isOpen ? '✓' : i + 1}</span>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <div style={{ fontWeight: 700, fontSize: 17, color: done || isOpen ? ds.dark : '#2B3647' }}>
                      {b.slots.length > 1 ? `Room ${i + 1}` : 'Your room'}{done ? ` · ${t.name}, number ${u.number}` : ''}</div>
                    <div style={{ color: ds.gray, fontSize: 14 }}>{done ? `Sleeps ${t.max_guests} · ${money(t.avg_rate_kobo)} a night` : 'Choose the room type, then the room number'}</div>
                  </div>
                  {done && <span style={{ fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: u.state === 'ready' ? '#DDF3E6' : '#FFF1D6', color: u.state === 'ready' ? GREEN : '#8A5A00' }}>{u.state === 'ready' ? 'Ready now' : `Ready about ${timeOf(u.ready_at)}`}</span>}
                  {done && <strong style={{ color: ds.dark }}>{money(t.total_kobo)}</strong>}
                  {!isOpen && <button type="button" style={{ ...(done ? quick(false) : btnG), minHeight: 40 }} onClick={() => b.setOpenSlot(s.id)}>{done ? 'Change' : `Choose ${b.slots.length > 1 ? `room ${i + 1}` : 'the room'}`}</button>}
                </div>
                {isOpen && (
                  <div style={{ marginTop: 16, display: 'grid', gap: 16 }}>
                    <div><span style={lab}>A · Room type</span>
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        {av.types.map((ty) => {
                          const sold = ty.units.length === 0
                          const left = ty.units.filter((x) => !b.taken(s.id).has(x.id)).length
                          const off = sold || left === 0
                          const on = s.typeId === ty.unit_type_id
                          return (
                            <button key={ty.unit_type_id} type="button" aria-pressed={on} disabled={off} onClick={() => b.setType(s.id, ty.unit_type_id)}
                              style={{ minWidth: 150, textAlign: 'left', display: 'grid', gap: 2, padding: '12px 14px', borderRadius: 12, fontFamily: ds.fontDm, cursor: off ? 'not-allowed' : 'pointer',
                                border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? '#F7F9FE' : off ? ds.light : '#fff', color: off ? '#4A5568' : ds.dark }}>
                              <span style={{ fontWeight: 700, fontSize: 15 }}>{ty.name}</span>
                              <span style={{ color: ds.gray, fontSize: 13 }}>{sold ? 'Sold out' : left === 0 ? 'All chosen' : `${money(ty.avg_rate_kobo)} · ${left} free`}</span>
                            </button>)
                        })}
                      </div></div>
                    {t && (
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
                          <span style={{ ...lab, margin: 0 }}>B · Which room will the guest have?</span>
                          <button type="button" style={{ ...quick(false), marginLeft: 'auto', minHeight: 34 }} onClick={() => b.suggest(s.id)}><Sparkles size={15} aria-hidden="true" />Suggest a room</button>
                        </div>
                        <RoomNumberPicker b={b} slot={s} t={t} />
                      </div>)}
                    {!t && <div style={{ color: ds.gray, fontSize: 14 }}>Choose a room type to see its rooms.</div>}
                  </div>)}
              </div>)
          })}
        </div>)}
      {av && av.available_soon.length > 0 && <p style={{ margin: '12px 0 0', color: ds.gray, fontSize: 13.5 }}>“Ready about” times are estimates until the room is cleaned.</p>}
      <NavBar sticky={b.mobile} totalText={b.totalText} onBack={b.back} backLabel="Back" canNext={b.canNext[2]} why={b.why[2]} nextLabel="Next: Guest names" onNext={b.next} />
    </StepCard>)
}

// ------------------------------------------------------------------ 4 Guests
export function StepGuests({ b }) {
  const g = b.guest, many = b.mode === 'many'
  return (
    <StepCard label="Guests">
      <Guide n={4} title="Who is booking, and who is staying?" text={many ? 'Only the person booking is required. Add each room’s guest now if you know them. You can add or change names later.' : 'Tell us who the guest is. We use this for the bill and the key card.'} />
      <h3 style={sec}>{many ? 'Booked by' : 'The guest'}</h3>
      <div style={grid}>
        <div><label style={lab} htmlFor="gs-n">Name</label>
          <input id="gs-n" style={{ ...inp, ...(b.field === 'guest_name' ? bad : {}) }} maxLength={120} autoComplete="off" value={g.guest_name} onChange={(e) => b.setG('guest_name', e.target.value)} /></div>
        <div><label style={lab} htmlFor="gs-p">Phone</label>
          <input id="gs-p" style={inp} inputMode="tel" maxLength={40} value={g.guest_phone} onChange={(e) => b.setG('guest_phone', e.target.value)} /></div>
        <div><label style={lab} htmlFor="gs-e">Email (optional)</label>
          <input id="gs-e" style={inp} type="email" maxLength={200} value={g.guest_email} onChange={(e) => b.setG('guest_email', e.target.value)} /></div>
      </div>
      <div style={{ marginTop: 16 }}><span style={lab}>How did they book</span><Seg value={g.source} options={SOURCES} label="How did they book" onChange={(v) => b.setG('source', v)} /></div>

      {!many && b.rooms[0] && (
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 18 }}>
          <div><span style={lab}>Adults</span><Counter value={b.slots[0].adults} min={1} max={50} label="adults" onChange={(n) => b.setSlot(b.slots[0].id, { adults: n })} /></div>
          <div><span style={lab}>Children</span><Counter value={b.slots[0].children} min={0} max={50} label="children" onChange={(n) => b.setSlot(b.slots[0].id, { children: n })} /></div>
        </div>)}
      {!many && b.rooms[0] && b.tooMany(b.rooms[0]) && <p role="alert" style={{ margin: '10px 0 0', color: '#C53030', fontSize: 14 }}>{b.rooms[0].t.name} sleeps up to {b.rooms[0].t.max_guests}. Reduce the guests or go back and pick a bigger room.</p>}

      {many && (
        <>
          <hr style={{ border: 0, borderTop: `1px solid ${ds.border}`, margin: '24px 0' }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
            <h3 style={{ ...sec, margin: 0, flex: 1 }}>Who is staying in each room</h3>
            <button type="button" style={quick(false)} onClick={b.sameNames}><Ic n="group" />Use the booker’s name for every room</button>
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {b.rooms.map((x, i) => {
              const over = b.tooMany(x)
              return (
                <div key={x.s.id} style={{ border: `1.5px solid ${over ? '#C53030' : ds.border}`, borderRadius: 12, padding: '14px 16px' }}>
                  <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div style={{ width: 170 }}><div style={{ fontWeight: 700, fontSize: 16, color: ds.dark }}>{roomLabel(x.u.number)}</div><div style={{ color: ds.gray, fontSize: 14 }}>{x.t.name} · sleeps {x.t.max_guests}</div></div>
                    <div style={{ flex: '1 1 180px' }}><label style={lab} htmlFor={`rg-${x.s.id}`}>Guest name (optional)</label>
                      <input id={`rg-${x.s.id}`} style={inp} maxLength={120} placeholder="Same as the person booking" value={x.s.guest_name} onChange={(e) => b.setSlot(x.s.id, { guest_name: e.target.value })} /></div>
                    <div style={{ flex: '0 1 200px' }}><label style={lab} htmlFor={`rc-${x.s.id}`}>Phone or email</label>
                      <input id={`rc-${x.s.id}`} style={inp} maxLength={200} placeholder="Optional" aria-invalid={!!contactProblem(x.s.contact)} value={x.s.contact} onChange={(e) => b.setSlot(x.s.id, { contact: e.target.value })} />
                      {contactProblem(x.s.contact) && <div role="alert" style={{ color: '#B42318', fontSize: 13, marginTop: 4 }}>{contactProblem(x.s.contact)}</div>}</div>
                    <div><span style={lab}>Adults</span><Counter value={x.s.adults} min={1} max={50} label={`adults in room ${i + 1}`} onChange={(n) => b.setSlot(x.s.id, { adults: n })} /></div>
                    <div><span style={lab}>Children</span><Counter value={x.s.children} min={0} max={50} label={`children in room ${i + 1}`} onChange={(n) => b.setSlot(x.s.id, { children: n })} /></div>
                  </div>
                  {over && <p role="alert" style={{ margin: '8px 0 0', color: '#C53030', fontSize: 14 }}>{x.t.name} sleeps up to {x.t.max_guests}.</p>}
                </div>)
            })}
          </div>
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 10 }}>A room without a name uses the booker’s name on its bill and key card. A phone or email is needed only if that guest will pay for their own room.</div>
        </>)}

      <div style={{ marginTop: 16 }}><label style={lab} htmlFor="gs-t">Notes (optional)</label>
        <input id="gs-t" style={inp} maxLength={2000} value={g.notes} onChange={(e) => b.setG('notes', e.target.value)} /></div>

      {b.canCheckInNow && (   /* CHECKIN-ASK-1: must be answered, nothing is picked for the desk */
        <fieldset style={{ margin: '18px 0 0', background: '#F2F5FD', border: '1px solid #C9D6F7', borderRadius: 12, padding: '12px 16px' }}>
          <legend style={{ fontWeight: 700, color: ds.dark, padding: '0 6px' }}>Is the guest here now? (required)</legend>
          {[[true, many ? 'Yes, check in the ready rooms' : 'Yes, check them in', many ? 'Rooms that are not ready stay booked, and you will be told which.' : 'One press books and checks them in.'],
            [false, 'No, they are arriving later', 'Home will keep reminding you until they are checked in.']].map(([v, title, sub]) => (
            <label key={title} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer', padding: '8px 0', minHeight: 44 }}>
              <input type="radio" name="gs-here" style={{ width: 20, height: 20, marginTop: 2, flex: 'none' }} checked={g.check_in_now === v} onChange={() => b.setG('check_in_now', v)} />
              <span><strong style={{ color: ds.dark }}>{title}</strong><span style={{ display: 'block', color: ds.gray, fontSize: 14 }}>{sub}</span></span>
            </label>))}
        </fieldset>)}
      <NavBar sticky={b.mobile} totalText={b.totalText} onBack={b.back} backLabel="Back to rooms" canNext={b.canNext[3]} why={b.why[3]} nextLabel="Next: Payment" onNext={b.next} />
    </StepCard>)
}

// ------------------------------------------------------------------ 5 Payment
function MethodFields({ b, fieldPrefix = 'pm' }) {
  const p = b.pay
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div><span style={lab}>How is the guest paying</span><Seg value={p.method} options={METHODS} label="Payment method" onChange={(m) => b.setPay((x) => ({ ...x, method: m, account: '' }))} /></div>
      {b.acctOpts.length > 1 && (
        <div style={{ maxWidth: 360 }}><label style={lab} htmlFor={`${fieldPrefix}-a`}>{b.acctKind === 'pos' ? 'Which POS terminal' : 'Which bank account'}</label>
          <select id={`${fieldPrefix}-a`} style={inp} value={p.account} onChange={(e) => b.setPay((x) => ({ ...x, account: e.target.value }))}>
            <option value="">Choose…</option>{b.acctOpts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>)}
      {b.acctOpts.length === 1 && <div style={{ color: ds.gray, fontSize: 14 }}>{b.acctKind === 'pos' ? 'Terminal' : 'Account'}: <strong style={{ color: ds.dark }}>{b.acctOpts[0].label}</strong></div>}
      <div style={{ maxWidth: 360 }}><label style={lab} htmlFor={`${fieldPrefix}-r`}>Reference (optional)</label>
        <input id={`${fieldPrefix}-r`} style={inp} maxLength={200} placeholder="Transfer or POS reference" value={p.reference} onChange={(e) => b.setPay((x) => ({ ...x, reference: e.target.value }))} /></div>
    </div>)
}

function AmountChoice({ on, title, amount, text, tag, onClick }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      style={{ flex: '1 1 170px', textAlign: 'left', display: 'grid', gap: 4, padding: 16, borderRadius: 16, cursor: 'pointer', fontFamily: ds.fontDm, border: `2px solid ${on ? ds.teal : ds.border}`, background: on ? '#F7F9FE' : '#fff', color: ds.dark }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ fontWeight: 700, fontSize: 16 }}>{title}</span>
        {tag && <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 9px', borderRadius: 999, background: '#E8EEFD', color: ds.tealDark }}>{tag}</span>}</span>
      <span style={{ fontWeight: 700, fontSize: 20, color: on ? ds.tealDark : ds.dark }}>{amount}</span>
      <span style={{ color: ds.gray, fontSize: 13.5 }}>{text}</span>
    </button>)
}

const HOLDS = [[6, 'In 6 hours'], [24, 'In 24 hours'], [48, 'In 48 hours']]

function GuestsPay({ b }) {
  const [moveTo, setMoveTo] = useState(null)          // index of the room the front desk wants to move the pay-now to, waiting for a yes
  const [undone, setUndone] = useState(null)          // room number whose "pay now" was just undone, to say so
  const h = b.hold
  return (
    <div style={{ display: 'grid', gap: 20, marginTop: 4 }}>
      <div style={grid}>
        <div><span style={lab}>Hold the rooms until</span>
          <div style={{ fontWeight: 700, fontSize: 16, color: ds.dark, marginBottom: 10 }}>{b.holdText}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {HOLDS.map(([hrs, label]) => <button key={hrs} type="button" style={quick(h.kind === 'hours' && h.hours === hrs)} onClick={() => b.setHold({ kind: 'hours', hours: hrs, at: '' })}>{label}</button>)}
            <button type="button" style={quick(h.kind === 'at')} onClick={() => b.setHold((x) => ({ ...x, kind: 'at' }))}><Ic n="hold" />Pick a time</button>
          </div>
          {h.kind === 'at' && <div style={{ marginTop: 10, maxWidth: 260 }}><label style={lab} htmlFor="hd-at">Pay by</label>
            <input id="hd-at" style={inp} type="datetime-local" value={h.at} onChange={(e) => b.setHold((x) => ({ ...x, at: e.target.value }))} /></div>}
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 8 }}>After this time unpaid rooms are flagged for you to release or extend. Nothing is released automatically.</div></div>
        {b.bankAccts.length > 1 && <div style={{ maxWidth: 360 }}><label style={lab} htmlFor="gp-acct">Guests pay into</label>
          <select id="gp-acct" style={inp} value={b.payTo} onChange={(e) => b.setPayTo(e.target.value)}>
            <option value="">The first bank account</option>{b.bankAccts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 6 }}>This account is written into each guest’s message.</div></div>}
        <div><span style={lab}>Send details by</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{VIA.map(([k, v]) => <button key={k} type="button" style={{ ...quick(b.via === k), display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => b.setVia(k)}><ViaIcon via={k} />{v}</button>)}</div>
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 8 }}>You press send on the next screen after saving. Each guest receives only their own room and amount.</div></div>
      </div>

      <div>
        <h3 style={sec}>What each person pays</h3>
        <div style={{ display: 'grid', gap: 10 }}>
          {b.rooms.map((x, i) => {
            const mine = b.payNow === i
            const need = !mine && !b.contactOk(x.s)
            return (
              <div key={x.s.id} style={{ border: `1.5px solid ${need ? '#E5C27A' : ds.border}`, borderRadius: 12, padding: '12px 14px', display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 170px' }}><div style={{ fontWeight: 700, color: ds.dark }}>{roomLabel(x.u.number)} · {x.t.name}</div>
                  <div style={{ color: ds.gray, fontSize: 14 }}>{x.s.guest_name.trim() || `${b.guest.guest_name.trim() || 'Booker'} (booker)`}</div></div>
                <div style={{ flex: '1 1 190px' }}><label style={{ ...lab, marginBottom: 4 }} htmlFor={`pc-${x.s.id}`}>Phone or email</label>
                  <input id={`pc-${x.s.id}`} style={{ ...inp, minHeight: 42, ...(need ? bad : {}) }} maxLength={200} placeholder={mine ? 'Not needed' : b.bookerHasContact ? 'Sent to the booker if blank' : 'Needed to send the details'} value={x.s.contact} onChange={(e) => b.setSlot(x.s.id, { contact: e.target.value })} />
                  {contactProblem(x.s.contact) && <div role="alert" style={{ color: '#B42318', fontSize: 13, marginTop: 4 }}>{contactProblem(x.s.contact)}</div>}</div>
                <div style={{ fontWeight: 700, fontSize: 17, color: ds.dark, minWidth: 90, textAlign: 'right' }}>{money(b.shares[i] || 0)}</div>
                <button type="button" aria-pressed={mine} aria-label={mine ? `Undo: do not take payment now for room ${x.u.number}` : `Pay room ${x.u.number} now`}
                  style={{ ...quick(mine), ...(mine ? { background: '#E8F7EE', borderColor: '#2E9E5B', color: '#1B6B3A' } : {}) }}
                  onClick={() => { if (mine) { setUndone(x.u.number); setMoveTo(null); b.setPayNow(null) } else if (b.payNow !== null) { setMoveTo(i) } else { setUndone(null); b.setPayNow(i) } }}>
                  {mine ? <><Check size={15} aria-hidden="true" />Paying now<span style={{ opacity: 0.55 }}>·</span><span style={{ textDecoration: 'underline' }}>Undo</span><X size={14} aria-hidden="true" /></> : 'Pay this room now'}
                </button>
              </div>)
          })}
        </div>
        <div style={{ color: ds.gray, fontSize: 14, marginTop: 8 }}>Each guest pays their own room price. If the booker is paying for one of the rooms now, press “Pay this room now” on it. Press the green button again to undo.</div>
        {moveTo !== null && b.payNow !== null && b.rooms[moveTo] && (
          <div role="alert" style={note('warn')}>
            <strong>Move the payment to room {b.rooms[moveTo].u.number}?</strong>
            <div style={{ margin: '4px 0 8px' }}>You are taking payment now for room {b.rooms[b.payNow].u.number}. Only one room can be paid now, so room {b.rooms[b.payNow].u.number} will wait for its guest to pay.</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={quick(false)} onClick={() => { b.setPayNow(moveTo); setMoveTo(null) }}>Yes, move it to room {b.rooms[moveTo].u.number}</button>
              <button type="button" style={quick(true)} onClick={() => setMoveTo(null)}>Keep room {b.rooms[b.payNow].u.number}</button>
            </div>
          </div>)}
        {undone && b.payNow === null && <div role="status" style={{ ...note(), display: 'flex', alignItems: 'center', gap: 8 }}><Check size={15} aria-hidden="true" />Payment for room {undone} removed. Every guest pays later and nothing is taken now.</div>}
      </div>

      {b.payNow !== null && b.rooms[b.payNow] && (
        <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '14px 16px' }}>
          <h3 style={{ ...sec, fontSize: 16 }}>Taking {money(b.shares[b.payNow] || 0)} now for room {b.rooms[b.payNow].u.number}</h3>
          <MethodFields b={b} fieldPrefix="pn" />
        </div>)}
    </div>)
}

// CAUTION-2: the deposit line of the payment step. `own` gives it its own way of paying (guests paying their own rooms).
function DepositRow({ b, own = false }) {
  if (!(b.cd.total > 0)) return null
  return (
    <div style={{ display: 'grid', gap: 10, borderTop: `1px solid ${ds.border}`, paddingTop: 14, marginTop: own ? 22 : 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
        <div><strong style={{ color: ds.dark }}>Caution deposit</strong><div style={{ color: ds.gray, fontSize: 13.5 }}>Set for this room · refundable</div></div>
        <strong style={{ color: ds.dark, fontSize: 19 }}>{money(b.cd.total)}</strong></div>
      {b.checkNow
        ? <div style={{ color: '#92400E', fontWeight: 700, fontSize: 13.5 }}>Needed now: the guest is checking in.</div>
        : <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[[true, 'Collect now'], [false, 'Collect at check-in']].map(([v, text]) => <button key={text} type="button" aria-pressed={b.cd.now === v} style={choice(b.cd.now === v)} onClick={() => b.cd.setNow(v)}>{text}</button>)}</div>}
      {own && b.cd.take && <PayWay value={b.cd.way} onChange={b.cd.setWay} accts={b.accts} id="bk-cd" />}
    </div>)
}

// CAUTION-2: room and deposit on one bill; how the guest is paying is asked once
function PayOnce({ b }) {
  const p = b.pay
  const many = b.mode === 'many'
  const room = b.payKind !== 'later'
  const shared = b.cd.take && !b.cd.sep
  const due = b.payKobo + (b.cd.take ? b.cd.total : 0)
  const kinds = [
    ...(b.depositDue > 0 ? [['deposit', `Booking deposit ${money(Math.min(b.depositDue, b.effective))}`]] : []),
    ...(b.payMode !== 'rest' ? [['full', 'Pay in full']] : []),
    ['other', 'Part payment'],
    ...(b.payMode !== 'rest' ? [['later', 'Pay later']] : []),
  ]
  const link = { border: 0, background: 'none', padding: 0, color: ds.tealDark, fontWeight: 700, fontSize: 14, textDecoration: 'underline', cursor: 'pointer', fontFamily: ds.fontDm, justifySelf: 'start' }
  return (
    <div style={{ display: 'grid', gap: 14, maxWidth: 560 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
        <div><strong style={{ color: ds.dark }}>{many ? `${b.rooms.length} rooms` : 'Room'}</strong><div style={{ color: ds.gray, fontSize: 13.5 }}>{b.nights} night{b.nights === 1 ? '' : 's'}</div></div>
        <strong style={{ color: ds.dark, fontSize: 19 }}>{money(b.effective)}</strong></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="group" aria-label="How much is paid now">
        {kinds.map(([k, text]) => <button key={k} type="button" aria-pressed={b.payKind === k} style={choice(b.payKind === k)} onClick={() => b.setPayKind(k)}>{text}</button>)}</div>
      {b.payKind === 'other' && <div style={{ width: 220 }}><label style={lab} htmlFor="pm-o">Amount (₦)</label>
        <input id="pm-o" style={inp} inputMode="decimal" value={p.other} onChange={(e) => b.setPay((x) => ({ ...x, other: e.target.value.replace(/[^0-9.]/g, '') }))} /></div>}
      {b.extraKobo > 0 && <p role="status" style={{ ...note('info'), margin: 0 }}>This is {money(b.extraKobo)} more than the total. It is saved as an advance{many ? ` on room ${b.advanceRoom}` : ''}: what the guest spends comes off it, and what is not used goes back to them.</p>}
      {b.payMode === 'rest' && <p style={{ margin: 0, color: ds.gray, fontSize: 14 }}>The rest is collected before check-in.</p>}
      <DepositRow b={b} />
      {b.cd.total > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, borderTop: `1px solid ${ds.border}`, paddingTop: 12, fontSize: 19, fontWeight: 800, color: ds.dark }}><span>To collect now</span><span>{money(due)}</span></div>}
      {(room || shared) && <MethodFields b={b} />}
      {many && room && b.payKobo > 0 && !b.extraKobo && <p style={{ ...note('info'), margin: 0 }}>One payment for all {b.rooms.length} rooms. It is shared between the rooms in proportion to what each one owes.</p>}
      {b.cd.take && b.cd.sep && <div style={{ display: 'grid', gap: 8, borderTop: `1px solid ${ds.border}`, paddingTop: 12 }}>
        <span style={lab}>How the {money(b.cd.total)} deposit is paid</span><PayWay value={b.cd.way} onChange={b.cd.setWay} accts={b.accts} id="bk-cd" /></div>}
      {b.cd.take && (room || b.cd.sep) && <button type="button" style={link} onClick={() => b.cd.setSep(!b.cd.sep)}>{b.cd.sep ? 'Pay both the same way' : 'The guest pays the deposit a different way'}</button>}
    </div>)
}

export function StepPayment({ b }) {
  const many = b.mode === 'many'
  const d = b.disc
  return (
    <StepCard label="Payment">
      <Guide n={5} title={many ? 'Who is paying?' : 'Discount and payment'}
        text={many ? 'Take payment from the booker now, or hold the rooms and send each guest what they owe. One payment from the booker is shared across the rooms.' : 'Take the deposit or the full amount now, or leave payment for later.'} />
      {many && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 22 }}>
          <AmountChoice on={b.payMode === 'booker'} title="Booker pays for all" amount="One payment" text={`${b.guest.guest_name.trim() || 'The booker'} pays now for all ${b.rooms.length} rooms`} onClick={() => b.setPayMode('booker')} />
          <AmountChoice on={b.payMode === 'rest'} title="Booker pays, rest later" amount="Deposit now" text="Pay a deposit now. Collect the rest before check-in." onClick={() => b.setPayMode('rest')} />
          <AmountChoice on={b.payMode === 'guests'} tag="New" title="Each guest pays own room" amount="Send payment details" text="Rooms are held. Each guest gets their own amount to pay." onClick={() => b.setPayMode('guests')} />
        </div>)}

      {!d.on ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button type="button" style={quick(false)} onClick={() => b.setDisc((x) => ({ ...x, on: true }))}><Plus size={15} aria-hidden="true" />Add a discount</button>
          <span style={{ color: ds.gray, fontSize: 14 }}>{b.opts.is_manager ? 'You can give any discount.' : b.limit > 0 ? `You can give up to ${b.limit}% without a manager. Anything more is sent to a manager to approve.` : 'A manager has to approve any discount.'}</span>
        </div>
      ) : (
        <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '12px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong style={{ color: ds.dark }}>Discount{many ? ' (shared across all the rooms)' : ''}</strong>
            <button type="button" style={quick(false)} onClick={() => b.setDisc({ on: false, kind: 'percent', value: '', reason: '' })}><Ic n="close" />Remove</button>
          </div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div><span style={lab}>Give it as</span><Seg value={d.kind} options={[['percent', 'Percent'], ['amount', 'Amount (₦)']]} label="Discount type" onChange={(k) => b.setDisc((x) => ({ ...x, kind: k, value: '' }))} /></div>
            <div style={{ width: 130 }}><label style={lab} htmlFor="dc-v">{d.kind === 'percent' ? 'Percent' : 'Naira'}</label>
              <input id="dc-v" style={inp} inputMode="decimal" value={d.value} onChange={(e) => b.setDisc((x) => ({ ...x, value: e.target.value.replace(/[^0-9.]/g, '') }))} /></div>
            <div style={{ flex: '1 1 220px' }}><label style={lab} htmlFor="dc-r">What for</label>
              <input id="dc-r" style={inp} maxLength={200} placeholder="Regular guest, corporate rate…" value={d.reason} onChange={(e) => b.setDisc((x) => ({ ...x, reason: e.target.value }))} /></div>
          </div>
          {b.discOk && !b.needsApproval && <p style={note('info')}>{money(b.discKobo)} off. It goes on the bill when you save.</p>}
          {b.needsApproval && <p style={note('warn')}>{b.limit > 0 ? `You can give up to ${b.limit}% (${money(b.allowed)}) without a manager.` : 'Only a manager can give a discount.'} The booking is saved now. A manager is asked to approve {money(b.discKobo)}, and it is added to the bill once they do.</p>}
        </div>)}
      <hr style={{ border: 0, borderTop: `1px solid ${ds.border}`, margin: '22px 0' }} />

      {many && b.payNote && b.payMode !== 'guests' && <div role="status" style={{ ...note(), marginTop: -10, marginBottom: 18 }}>{b.payNote}</div>}
      {b.payMode === 'guests' ? <><GuestsPay b={b} /><DepositRow b={b} own /></> : <PayOnce b={b} />}
      {b.payMode !== 'guests' && !b.checkNow && (
        <div style={{ marginTop: 22, maxWidth: 320 }}>
          <label style={lab} htmlFor="ab-t">Guest will arrive by (optional)</label>
          <input id="ab-t" type="time" style={inp} value={b.arriveBy} onChange={(e) => b.setArriveBy(e.target.value)} />
          <p style={{ margin: '8px 0 0', color: ds.gray, fontSize: 13.5 }}>On {niceDay(b.ci)}. If this time passes, the booking shows under Late arrivals on Today. The room is never released by itself.</p>
        </div>)}
      <NavBar sticky={b.mobile} totalText={b.totalText} onBack={b.back} backLabel="Back to guests" canNext={b.canNext[4]} why={b.why[4]} nextLabel="Next: Review" onNext={b.next} />
    </StepCard>)
}

// ------------------------------------------------------------------ 6 Review
function Block({ title, onChange, children }) {
  return (
    <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '16px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ fontWeight: 700, fontSize: 17, color: ds.dark, flex: 1 }}>{title}</div>
        <button type="button" style={{ background: 'none', border: 0, color: ds.tealDark, fontWeight: 700, fontSize: 14, cursor: 'pointer', textDecoration: 'underline', fontFamily: ds.fontDm }} onClick={onChange}>Change</button>
      </div>{children}</div>)
}
const KV = ({ k, v }) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '3px 0', fontSize: 15 }}><span style={{ color: ds.gray }}>{k}</span><span style={{ fontWeight: 600, color: ds.dark, textAlign: 'right' }}>{v}</span></div>

export function StepReview({ b }) {
  const g = b.guest, many = b.mode === 'many'
  const guestsPay = b.payMode === 'guests'
  const nowShare = b.payNow !== null ? (b.shares[b.payNow] || 0) : 0
  return (
    <StepCard label="Review">
      <Guide n={6} title="Check everything, then save" text="Nothing is saved until you press the blue button. Use Change to fix anything." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 14 }}>
          <Block title="Stay" onChange={() => b.go(0)}>
            <KV k="Check-in" v={niceDay(b.ci)} /><KV k="Check-out" v={niceDay(b.co)} /><KV k="Nights" v={b.nights} />
            <KV k="Booking" v={many ? `${b.rooms.length} rooms${g.company.trim() ? ` · ${g.company.trim()}` : ''}` : 'One room'} /></Block>
          <Block title="Rooms and guests" onChange={() => b.go(3)}>
            {b.rooms.map((x) => <KV key={x.s.id} k={`${roomLabel(x.u.number)} · ${x.t.name}`} v={x.s.guest_name.trim() || (many ? `${g.guest_name.trim()} (booker)` : g.guest_name.trim())} />)}
            <KV k="Guests" v={`${b.rooms.reduce((n, x) => n + x.s.adults + x.s.children, 0)} in ${b.rooms.length} room${b.rooms.length === 1 ? '' : 's'}`} /></Block>
        </div>
        <div style={{ display: 'grid', gap: 14 }}>
          <Block title={many ? 'Booked by' : 'Guest'} onChange={() => b.go(3)}>
            <KV k="Name" v={g.guest_name.trim()} />{g.guest_phone.trim() && <KV k="Phone" v={g.guest_phone.trim()} />}
            <KV k="How" v={(SOURCES.find(([k]) => k === g.source) || [])[1]} />
            {b.checkNow && <KV k="Check-in" v={many ? 'Check in the ready rooms now' : 'Check in now'} />}</Block>
          <Block title="Money" onChange={() => b.go(4)}>
            <KV k="Room total" v={money(b.total)} /><KV k="Discount" v={b.appliedNow > 0 ? `−${money(b.appliedNow)}` : b.needsApproval ? `${money(b.discKobo)} waits for a manager` : 'None'} />
            {guestsPay ? (<>
              <KV k="Paying now" v={b.payNow !== null ? `${money(nowShare)} for room ${b.rooms[b.payNow]?.u.number}` : '₦0'} />
              <KV k="Guests pay" v={`${money(Math.max(0, b.effective - nowShare))} by ${b.holdText}`} />
              <KV k="Details sent by" v={(VIA.find(([k]) => k === b.via) || [])[1]} /></>)
              : (<><KV k="Paying now" v={b.payKobo > 0 ? `${money(b.payKobo)} by ${(METHODS.find(([k]) => k === b.pay.method) || [])[1]}` : '₦0'} />
                <KV k="Left to pay" v={money(Math.max(0, b.effective - b.payKobo))} />
                {b.extraKobo > 0 && <KV k="Extra to spend (advance)" v={money(b.extraKobo)} />}</>)}
            {b.cd.total > 0 && <KV k="Caution deposit (refundable)" v={b.cd.take ? `${money(b.cd.total)} by ${(METHODS.find(([k]) => k === b.cd.used.method) || [])[1] || '—'}` : `${money(b.cd.total)} at check-in`} />}
            {b.cd.take && <KV k="To collect now" v={money((guestsPay ? nowShare : b.payKobo) + b.cd.total)} />}</Block>
        </div>
      </div>
      {b.checkNow && (
        <div style={{ marginTop: 16, border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '14px 16px' }}>
          <h3 style={{ ...sec, fontSize: 16 }}>ID details for check-in (if required)</h3>
          <div style={grid}>
            <div><label style={lab} htmlFor="gs-it">ID type</label>
              <IdTypeSelect id="gs-it" style={inp} value={g.id_type} onChange={(v) => b.setG('id_type', v)} /></div>
            <div><label style={lab} htmlFor="gs-in">ID number</label>
              <input id="gs-in" style={{ ...inp, ...(b.field === 'id_number' ? bad : {}) }} maxLength={60} value={g.id_number} onChange={(e) => b.setG('id_number', e.target.value)} /></div>
          </div>
        </div>)}
      <div style={{ marginTop: 16, background: ds.light, borderRadius: 12, padding: '12px 16px', color: ds.gray, fontSize: 14 }}>
        {guestsPay ? 'After saving you can send each guest their payment details, extend the hold, or release rooms that are not paid.' : 'After saving you can print or send the confirmation, take another payment, or open the group.'}</div>
      <NavBar sticky={b.mobile} totalText={b.totalText} onBack={b.back} backLabel="Back to payment" canNext={b.canNext[5]} why={b.why[5]} busy={b.busy} last nextLabel={b.saveLabel} onNext={b.submit} />
    </StepCard>)
}
