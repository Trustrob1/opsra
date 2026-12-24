/**
 * frontend/src/modules/hospitality/ServiceDesk.jsx
 * SERVICES-1 - laundry and other services taken at the desk.
 *   NewServiceDialog   find the checked-in guest (room or name), count the items, save. Money is taken when it is done.
 *   SetupServices      owner or manager: the list of services, items and prices, with a copy to the other branch.
 */
import { useEffect, useState } from 'react'
import { ChevronRight, Minus, Plus, Search, Trash2 } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { lab, inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { pill } from './tabPill'
import { getDeskForm, addDeskRequest, getHotelServices, createHotelService, updateHotelService, hospError, toNaira, niceDay, isoToday } from '../../services/hospitality.service'
import { READY_LAUNDRY, WHEN, findGuests, pickedLines, totalKobo, kindOf, cleanService } from './serviceDeskLogic'

const tap = { minHeight: 44 }
const money = (kobo) => naira(toNaira(kobo))
const square = { ...btnG, minWidth: 44, minHeight: 44, padding: 0 }
const link = { border: 0, background: 'none', color: ds.teal, fontWeight: 800, fontSize: 14, cursor: 'pointer', textAlign: 'left', minHeight: 40, padding: 0, fontFamily: ds.fontDm }
const box = { border: `1px solid ${ds.border}`, borderRadius: 12 }
const leaves = (day) => (!day ? '' : day <= isoToday() ? 'Leaves today' : `Leaves ${niceDay(day)}`)

export function NewServiceDialog({ property, canManage, onClose, onDone, onSetup }) {
  const phone = useIsMobile()
  const [form, setForm] = useState(null)
  const [q, setQ] = useState('')
  const [guest, setGuest] = useState(null)
  const [serviceId, setServiceId] = useState('')
  const [qty, setQty] = useState({})
  const [option, setOption] = useState('')
  const [plate, setPlate] = useState('')
  const [note, setNote] = useState('')
  const [when, setWhen] = useState('now')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  useEffect(() => { getDeskForm(property.id).then((f) => { setForm(f); setServiceId(f.services[0]?.id || '') }).catch((e) => setFail(hospError(e))) }, [property.id])
  const services = form?.services || []
  const service = services.find((s) => s.id === serviceId)
  const lines = pickedLines(service, qty)
  const total = totalKobo(service, qty)
  const ready = !!service && (service.price_mode !== 'per_item' || lines.length > 0) && (!service.options?.length || option) && (!service.asks_plate || plate.trim())
  const pickService = (id) => { setServiceId(id); setQty({}); setOption(''); setPlate(''); setFail('') }
  const step = (name, by) => setQty((x) => ({ ...x, [name]: Math.min(30, Math.max(0, (x[name] || 0) + by)) }))
  const save = async () => {
    setBusy(true); setFail('')
    try {
      await addDeskRequest(property.id, { reservation_id: guest.reservation_id, service_id: service.id, pickup: when, lines: lines.map((l) => ({ name: l.name, quantity: l.quantity })),
        ...(option ? { option } : {}), ...(plate.trim() ? { plate: plate.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
      onDone(`${service.name} saved for room ${guest.room}. Take payment when it is done, from Reservations › Requests.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  const found = findGuests(form?.guests || [], q)
  // every service is shown from the start, so nobody thinks one is missing
  const tabs = services.length > 1 && <div role="tablist" aria-label="Service" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
    {services.map((s) => <button key={s.id} type="button" role="tab" aria-selected={serviceId === s.id} style={pill(serviceId === s.id)} onClick={() => pickService(s.id)}>{s.name}</button>)}</div>
  return (
    <Dialog title="Laundry and services" subtitle={property.name} onClose={onClose} phone={phone} width={560}>
      {fail && <div style={{ ...errBox, marginBottom: 12 }} role="alert">{fail}</div>}
      {!form ? (!fail && <div style={{ color: ds.gray }}><Loading list /></div>) : services.length === 0 ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, color: ds.gray }}>No services are set up here yet.{canManage ? '' : ' Ask the owner or manager to add them.'}</p>
          {canManage && <button type="button" style={{ ...btnP, ...tap }} onClick={onSetup}>Set up services</button>}
        </div>) : !guest ? (
        <div style={{ display: 'grid', gap: 10 }}>
          {tabs}
          <div style={{ fontWeight: 700, color: ds.dark }}>Who is it for?</div>
          <div style={{ position: 'relative' }}>
            <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: 14, color: ds.gray }} />
            <input aria-label="Search by room number or guest name" placeholder="Room number or guest name" autoFocus value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inp, ...tap, paddingLeft: 36 }} />
          </div>
          <div style={{ fontSize: 13, color: ds.gray }}>{form.guests.length === 1 ? '1 guest is checked in' : `${form.guests.length} guests are checked in`}</div>
          {found.length === 0 ? <p style={{ margin: 0, color: ds.gray }}>{form.guests.length ? 'No checked-in guest matches that.' : 'Nobody is checked in. Check the guest in first.'}</p> : (
            <div style={{ ...box, maxHeight: 320, overflowY: 'auto' }}>
              {found.map((g, n) => (
                <button key={g.reservation_id} type="button" onClick={() => setGuest(g)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', border: 0, borderTop: n ? `1px solid ${ds.border}` : 0, background: '#fff', minHeight: 56, padding: '8px 14px', cursor: 'pointer', fontFamily: ds.fontDm }}>
                  <span style={{ fontWeight: 800, fontSize: 16, color: ds.dark, minWidth: 48 }}>{g.room}</span>
                  <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block', fontWeight: 600, color: ds.dark }}>{g.guest_name}</span><span style={{ fontSize: 13, color: ds.gray }}>{leaves(g.check_out)}</span></span>
                  <ChevronRight size={16} aria-hidden="true" color={ds.gray} />
                </button>))}
            </div>)}
        </div>) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ ...box, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 8px 8px 14px' }}>
            <span style={{ fontWeight: 700, color: ds.dark }}>Room {guest.room} · {guest.guest_name}</span>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => setGuest(null)}>Change guest</button>
          </div>
          {tabs}
          {service?.price_mode === 'per_item' && <div style={box}>
            {(service.items || []).map((i, n) => (
              <div key={i.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px 8px 14px', borderTop: n ? `1px solid ${ds.border}` : 0 }}>
                <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block', fontWeight: 600, color: ds.dark }}>{i.name}</span><span style={{ fontSize: 13, color: ds.gray }}>{money(i.price_kobo)}</span></span>
                <button type="button" style={disabled(square, !qty[i.name])} disabled={!qty[i.name]} aria-label={`One less ${i.name}`} onClick={() => step(i.name, -1)}><Minus size={16} /></button>
                <span aria-live="polite" style={{ minWidth: 26, textAlign: 'center', fontWeight: 800, color: ds.dark }}>{qty[i.name] || 0}</span>
                <button type="button" style={square} aria-label={`One more ${i.name}`} onClick={() => step(i.name, 1)}><Plus size={16} /></button>
              </div>))}
          </div>}
          {service?.options?.length > 0 && <div><label style={lab} htmlFor="sd-opt">Choice</label>
            <select id="sd-opt" style={{ ...inp, ...tap }} value={option} onChange={(e) => setOption(e.target.value)}><option value="">Choose one</option>{service.options.map((o) => <option key={o} value={o}>{o}</option>)}</select></div>}
          {service?.asks_plate && <div><label style={lab} htmlFor="sd-plate">Car plate number</label><input id="sd-plate" style={{ ...inp, ...tap }} maxLength={20} value={plate} onChange={(e) => setPlate(e.target.value)} /></div>}
          <div><div style={lab} id="sd-when">When is it needed?</div>
            <div role="group" aria-labelledby="sd-when" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {WHEN.map(([v, l]) => <button key={v} type="button" aria-pressed={when === v} style={pill(when === v)} onClick={() => setWhen(v)}>{l}</button>)}</div></div>
          <div><label style={lab} htmlFor="sd-note">Note (optional)</label><input id="sd-note" style={{ ...inp, ...tap }} maxLength={300} placeholder="e.g. Needed by 6pm" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div style={{ ...box, background: '#F6F8FB', padding: '10px 14px', display: 'grid', gap: 4 }}>
            {lines.map((l) => <div key={l.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, color: ds.gray }}><span>{l.quantity} × {l.name}</span><span>{money(l.price_kobo * l.quantity)}</span></div>)}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: ds.dark }}><span>Total</span><span>{service?.price_mode === 'on_request' ? 'Price agreed later' : money(total)}</span></div>
          </div>
          <div style={{ fontSize: 13, color: ds.gray }}>Payment is taken when {service?.kind === 'laundry' ? 'the clothes are returned' : 'it is done'}.</div>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy || !ready)} disabled={busy || !ready} onClick={save}>{busy ? 'Saving…' : service?.kind === 'laundry' ? 'Save laundry' : 'Save'}</button>
        </div>)}
    </Dialog>)
}

let rowKey = 0
const row = (name = '', price = '') => ({ key: ++rowKey, name, price })
const toCard = (s) => ({ key: ++rowKey, id: s.id, name: s.name, plain: s.price_mode === 'per_item' && s.provider !== 'outside', items: (s.items || []).map((i) => row(i.name, String(toNaira(i.price_kobo)))) })
const newLaundry = () => ({ key: ++rowKey, id: null, name: 'Laundry', plain: true, items: READY_LAUNDRY.map((n) => row(n)) })

export function SetupServices({ property, properties = [], onClose, onDone }) {
  const phone = useIsMobile()
  const others = properties.filter((p) => p.id !== property.id)
  const [cards, setCards] = useState(null)
  const [removed, setRemoved] = useState([])
  const [copy, setCopy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  useEffect(() => {
    getHotelServices(property.id).then((all) => { const on = all.filter((s) => s.is_active !== false); setCards(on.length ? on.map(toCard) : [newLaundry()]) }).catch((e) => setFail(hospError(e)))
  }, [property.id])
  const change = (key, patch) => setCards((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)))
  const changeRow = (c, key, patch) => change(c.key, { items: c.items.map((r) => (r.key === key ? { ...r, ...patch } : r)) })
  const remove = (c) => { setCards((cs) => cs.filter((x) => x.key !== c.key)); if (c.id) setRemoved((r) => [...r, c]) }

  const save = async () => {
    const plain = cards.filter((c) => c.plain)
    const cleaned = plain.map((c) => ({ card: c, ...cleanService(c) }))
    const bad = cleaned.find((c) => c.error)
    if (bad) { setFail(bad.error); return }
    setBusy(true); setFail('')
    const fields = (c) => ({ name: c.name, price_mode: 'per_item', items: c.items, is_active: true, ...(kindOf(c.name) === 'other' ? {} : { kind: kindOf(c.name) }) })
    const fresh = (c) => ({ kind: 'other', handled_by: 'front_desk', ...fields(c) })
    try {
      for (const c of removed) await updateHotelService(c.id, { is_active: false })
      for (const c of cleaned) {
        if (c.card.id) await updateHotelService(c.card.id, fields(c))
        else { const made = await createHotelService(property.id, fresh(c)); change(c.card.key, { id: made.id }) }     // kept, so a second try does not add it twice
      }
      if (copy) {
        for (const p of others) {
          const there = await getHotelServices(p.id)
          const same = (name) => there.find((s) => s.name.toLowerCase() === name.toLowerCase())
          for (const c of removed) { const hit = same(c.name); if (hit) await updateHotelService(hit.id, { is_active: false }) }
          for (const c of cleaned) { const hit = same(c.name); if (hit) await updateHotelService(hit.id, fields(c)); else await createHotelService(p.id, fresh(c)) }
        }
      }
      onDone('Services saved.')
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }

  return (
    <Dialog title="Services" subtitle={`What the front desk can record at ${property.name}`} onClose={onClose} phone={phone} width={600}>
      {fail && <div style={{ ...errBox, marginBottom: 12 }} role="alert">{fail}</div>}
      {!cards ? (!fail && <div style={{ color: ds.gray }}><Loading list /></div>) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {cards.map((c) => (
            <div key={c.key} style={{ ...box, padding: 12, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <input aria-label="Service name" placeholder="Service name, e.g. Laundry" maxLength={60} style={{ ...inp, ...tap, flex: 1, minWidth: 0, fontWeight: 700 }} value={c.name} readOnly={!c.plain} onChange={(e) => change(c.key, { name: e.target.value })} />
                <button type="button" style={{ ...btnG, ...tap, color: ds.red }} onClick={() => remove(c)}>Remove</button>
              </div>
              {!c.plain ? <div style={{ fontSize: 13, color: ds.gray }}>This one is priced differently. Change it under Online booking.</div> : <>
                {c.items.map((r, n) => (
                  <div key={r.key} style={{ display: 'flex', gap: 8 }}>
                    <input aria-label={`Item ${n + 1}`} placeholder="Item" maxLength={40} style={{ ...inp, ...tap, flex: 1, minWidth: 0 }} value={r.name} onChange={(e) => changeRow(c, r.key, { name: e.target.value })} />
                    <input aria-label={`Price of ${r.name || `item ${n + 1}`} in naira`} placeholder="Price ₦" inputMode="decimal" style={{ ...inp, ...tap, width: 110, flex: 'none' }} value={r.price} onChange={(e) => changeRow(c, r.key, { price: e.target.value.replace(/[^0-9.,]/g, '') })} />
                    <button type="button" style={{ ...square, flex: 'none' }} aria-label={`Remove ${r.name || `item ${n + 1}`}`} onClick={() => change(c.key, { items: c.items.filter((x) => x.key !== r.key) })}><Trash2 size={16} /></button>
                  </div>))}
                <button type="button" style={link} onClick={() => change(c.key, { items: [...c.items, row()] })}>+ Add item</button>
              </>}
            </div>))}
          <button type="button" style={link} onClick={() => setCards((cs) => [...cs, { key: ++rowKey, id: null, name: '', plain: true, items: [row()] }])}>+ Add a service</button>
          {others.length > 0 && <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, fontSize: 14, color: ds.dark, cursor: 'pointer' }}>
            <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} style={{ width: 18, height: 18 }} />
            Use the same list at {others.map((p) => p.name).join(' and ')}</label>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" style={{ ...btnG, ...tap }} onClick={onClose}>Cancel</button>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>)}
    </Dialog>)
}
