/**
 * frontend/src/modules/hospitality/ShortStaySettings.jsx
 * SHORT-STAY-2 — Settings › Hospitality, per property: switch short stays on, set up plans and prices, extra time and
 * cleaning gap, and copy the plans to another property. It saves on its own, apart from the other settings.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import Loading from '../../components/Loading'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getShortStay, saveShortStaySettings, createShortStayPlan, updateShortStayPlan, removeShortStayPlan, setShortStayPrices,
  copyShortStayPlans, getUnitTypes, getUnits, getProperties, hospError, toKobo, toNaira,
} from '../../services/hospitality.service'
import { Dialog } from './BookingScreenParts'
import { emptyPlan, planForm, planProblem, planBody, priceRows, planLength, typePrice, simplePrice, simpleForm, hasPrice, examples } from './shortStayLogic'

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, alignItems: 'end' }
const h = { margin: '0 0 6px', fontSize: 16, color: ds.dark }
const note = { margin: '0 0 12px', color: ds.gray, fontSize: 13.5 }
const check = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, fontSize: 15, color: ds.dark }
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']       // 0 = Monday, as the server counts them
const money = (kobo) => nairaShort(toNaira(kobo))
const big = { ...inp, minHeight: 52, fontSize: 20, fontWeight: 700 }
const line = { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 17, color: ds.dark }
const pair = { display: 'inline-flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap' }
const link = { border: 0, background: 'none', padding: 0, minHeight: 44, color: ds.teal, fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: ds.fontDm }
const pill = (on) => ({ minHeight: 44, minWidth: 56, padding: '0 16px', borderRadius: 999, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: ds.dark, fontSize: 14, fontWeight: on ? 700 : 500, cursor: 'pointer', fontFamily: ds.fontDm })

/** A naira box that shows 20,000 while the value kept is 20000. */
function Amount({ value, onChange, label, style, ...rest }) {
  const [whole, part] = String(value ?? '').split('.')
  const shown = whole ? `${Number(whole).toLocaleString('en-NG')}${part === undefined ? '' : `.${part}`}` : ''
  return <input {...rest} aria-label={label} inputMode="decimal" style={style} value={shown}
    onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))} />
}

const toForm = (s) => ({ ...s, ss_extra_hour: s.ss_extra_hour_kobo ? String(toNaira(s.ss_extra_hour_kobo)) : '', ss_open_time: s.ss_open_time || '', ss_close_time: s.ss_close_time || '', ss_days: s.ss_days || [0, 1, 2, 3, 4, 5, 6] })

export default function ShortStaySettings({ property, canManage }) {
  const [data, setData] = useState(null)
  const [f, setF] = useState(null)
  const [types, setTypes] = useState([])
  const [units, setUnits] = useState([])
  const [others, setOthers] = useState([])
  const [edit, setEdit] = useState(null)        // { id, form } while a plan is open
  const [simple, setSimple] = useState(null)    // the one-line price; null when there are several plans (or an hourly one)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const phone = useIsMobile()
  const off = !canManage

  const load = useCallback((keepForm = false) => Promise.all([getShortStay(property.id), getUnitTypes(property.id)]).then(([x, t]) => {
    const active = (t || []).filter((r) => r.is_active !== false)
    setTypes(active); setData(x); setSimple(simplePrice(x.plans, active.map((r) => r.id)))
    if (!keepForm) setF(toForm(x.settings))
  }), [property.id])
  useEffect(() => {
    load().catch((e) => setErr(hospError(e)))
    getUnits(property.id).then((u) => setUnits((u || []).filter((x) => x.is_active !== false))).catch(() => {})
    getProperties().then((p) => setOthers((p || []).filter((x) => x.id !== property.id))).catch(() => {})
  }, [property.id, load])

  if (!data || !f) return err ? <section style={card}><div style={errBox} role="alert">{err}</div></section> : <section style={{ ...card, color: ds.gray }}><Loading list /></section>

  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setMsg('') }
  const run = async (fn, done) => {
    setBusy(true); setErr(''); setMsg('')
    try { const out = await fn(); if (done) setMsg(typeof done === 'function' ? done(out) : done) } catch (e) { setErr(e?.response ? hospError(e) : e.message || hospError(e)) } finally { setBusy(false) }
  }

  const switchOn = (on) => run(async () => { await saveShortStaySettings(property.id, { short_stay_enabled: on }); set('short_stay_enabled', on) }, on ? 'Short stays are on.' : 'Short stays are off.')

  const typeIds = types.map((t) => t.id)
  const price = (patch) => { setSimple((x) => ({ ...x, ...patch })); setMsg(''); setErr('') }

  const saveAll = () => run(async () => {
    const withPlan = simple && (simple.id || hasPrice(simple))
    const form = withPlan ? simpleForm(simple, typeIds) : null
    if (withPlan) {
      if (!types.length) throw new Error('Add your room types under Rooms and prices first.')
      const wrong = planProblem(form)
      if (wrong) throw new Error(wrong)
    }
    const s = await saveShortStaySettings(property.id, {
      ss_extra_hour_kobo: toKobo(f.ss_extra_hour), ss_rounding: f.ss_rounding,
      ss_grace_minutes: Math.min(120, Math.max(0, Math.round(Number(f.ss_grace_minutes) || 0))),
      ss_gap_minutes: Math.min(240, Math.max(0, Math.round(Number(f.ss_gap_minutes) || 0))),
      ss_open_time: f.ss_open_time || null, ss_close_time: f.ss_close_time || null, ss_days: f.ss_days, ss_require_id: f.ss_require_id,
    })
    setF(toForm(s))
    if (withPlan) {
      let id = simple.id
      if (id) await updateShortStayPlan(id, planBody(form))
      else { id = (await createShortStayPlan(property.id, planBody(form))).id; setSimple((x) => ({ ...x, id })) }   // a failed price save must not make a second plan
      await setShortStayPrices(id, priceRows(form))
      await load(true)
    }
  }, 'Saved.')

  const savePlan = () => run(async () => {
    const body = planBody(edit.form)
    let id = edit.id
    if (id) await updateShortStayPlan(id, body)
    else { id = (await createShortStayPlan(property.id, body)).id; setEdit((x) => ({ ...x, id })) }   // a failed price save must not make a second plan
    await setShortStayPrices(id, priceRows(edit.form))
    await load(true)
    setEdit(null)
  }, 'Plan saved.')

  const remove = () => {
    if (!window.confirm(`Remove the plan “${edit.form.name}”? Stays already booked are not changed.`)) return
    run(async () => { await removeShortStayPlan(edit.id); await load(true); setEdit(null) }, 'Plan removed.')
  }

  const copy = (to) => {
    const name = others.find((p) => p.id === to)?.name
    if (!window.confirm(`Copy these plans and extra-time rules to ${name}? Selling is not switched on there, and one-room prices are not copied.`)) return
    run(() => copyShortStayPlans(property.id, to), (r) => [
      `${r.copied} plan${r.copied === 1 ? '' : 's'} copied to ${name}.`,
      r.already_there.length ? `Already there, left alone: ${r.already_there.join(', ')}.` : '',
      r.types_missing.length ? `No matching room type there, so no price for: ${r.types_missing.join(', ')}.` : '',
    ].filter(Boolean).join(' '))
  }

  const form = edit?.form
  const setPlan = (patch) => setEdit((x) => ({ ...x, form: { ...x.form, ...patch } }))
  const setRoom = (i, patch) => setPlan({ rooms: form.rooms.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  const problem = form ? planProblem(form) : ''

  const same = simple && !simple.byType
  const shownPrice = same ? simple.price : simple ? simple.types[typeIds[0]] : ''
  const pays = simple ? examples(simple.hours, shownPrice, f.ss_extra_hour) : []
  const plan = simple?.id ? data.plans[0] : null
  const openPlan = (p) => { setErr(''); setEdit(p ? { id: p.id, form: planForm(p) } : { id: null, form: emptyPlan() }) }
  const daysText = f.ss_days.length === 7 ? 'every day' : f.ss_days.map((i) => DAYS[i]).join(', ')
  const summary = `${f.ss_grace_minutes} min grace · ${f.ss_gap_minutes} min to clean · ${f.ss_open_time && f.ss_close_time ? `starts ${f.ss_open_time} to ${f.ss_close_time}` : 'any time'}, ${daysText}`

  return (
    <section style={{ ...card, display: 'grid', gap: 16 }} aria-label="Short stays">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h3 style={h}>Short stays (rooms by the hour)</h3>
          <p style={{ ...note, margin: 0 }}>Each property has its own prices. A short stay can only go into a room that is vacant.</p>
        </div>
        <label style={{ ...check, fontWeight: 700 }}><input type="checkbox" role="switch" disabled={off || busy} checked={!!f.short_stay_enabled} onChange={(e) => switchOn(e.target.checked)} />Selling short stays</label>
      </div>
      {f.short_stay_enabled && !data.plans.length && <div role="status" style={{ background: '#FFF1D6', color: '#7A5300', borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>Short stays can’t be booked yet. Enter your price below and save.</div>}

      <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 16, display: 'grid', gap: 14 }}>
        <strong style={{ color: ds.dark, fontSize: 15 }}>{simple ? 'Your price' : 'Plans and prices'}</strong>

        {simple && <>
          <div style={line}>
            <input aria-label="Number of hours" inputMode="numeric" disabled={off} style={{ ...big, width: 84, textAlign: 'center' }} value={simple.hours} onChange={(e) => price({ hours: e.target.value.replace(/[^0-9]/g, '').slice(0, 2) })} />
            <span>{simple.hours === '1' ? 'hour costs' : 'hours cost'}</span>
            {same && <span style={pair}><b>₦</b><Amount label="Price in naira" disabled={off} style={{ ...big, width: 180 }} placeholder="0" value={simple.price} onChange={(v) => price({ price: v })} /></span>}
          </div>
          {!same && (
            <div style={grid}>
              {types.map((t) => <div key={t.id}><label style={lab} htmlFor={`ss-t-${t.id}`}>{t.name} (₦)</label><Amount id={`ss-t-${t.id}`} disabled={off} style={big} value={simple.types[t.id] ?? ''} onChange={(v) => price({ types: { ...simple.types, [t.id]: v } })} /></div>)}
            </div>)}
        </>}

        <div style={line}>
          <span>Each extra hour costs</span>
          <span style={pair}><b>₦</b><Amount label="Extra hour price in naira" disabled={off} style={{ ...big, width: 180 }} placeholder="0" value={f.ss_extra_hour} onChange={(v) => set('ss_extra_hour', v)} /></span>
        </div>

        {pays.length > 0 && (
          <div style={{ background: ds.mint, borderRadius: 12, padding: '14px 16px', display: 'flex', gap: '10px 28px', flexWrap: 'wrap' }} aria-live="polite">
            <div style={{ flexBasis: '100%', fontSize: 13, color: ds.gray }}>What a guest pays{same ? '' : ` (${types[0]?.name})`}</div>
            {pays.map(([hrs, total]) => <div key={hrs}><div style={{ fontSize: 13, color: ds.gray }}>{hrs} {hrs === 1 ? 'hour' : 'hours'}</div><div style={{ fontSize: 22, fontWeight: 700, color: ds.dark }}>{nairaShort(total)}</div></div>)}
          </div>)}

        {simple && !off && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div role="group" aria-label="Which rooms" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" aria-pressed={same} style={pill(same)} onClick={() => price({ byType: false, price: simple.price || simple.types[typeIds[0]] || '' })}>Same price for every room</button>
              <button type="button" aria-pressed={!same} style={pill(!same)} onClick={() => price({ byType: true, types: same ? Object.fromEntries(typeIds.map((id) => [id, simple.price])) : simple.types })}>Different by room type</button>
            </div>
            {plan && <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
              <button type="button" style={link} onClick={() => openPlan(plan)}>More options</button>
              <button type="button" style={link} onClick={() => openPlan(null)}>+ Add another length</button></div>}
          </div>)}

        {!simple && <>
          {data.plans.map((p) => (
            <div key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 14px', border: `1px solid ${ds.border}`, borderRadius: 12 }}>
              <div style={{ flex: '1 1 160px' }}>
                <div style={{ fontWeight: 700, color: ds.dark }}>{p.name}</div>
                <div style={{ color: ds.gray, fontSize: 13.5 }}>{planLength(p)} · {p.mode === 'per_hour' ? 'price per hour' : 'fixed price'}{p.deposit_kobo ? ` · deposit ${money(p.deposit_kobo)}` : ''}</div>
              </div>
              <div style={{ flex: '2 1 240px', display: 'flex', gap: '4px 16px', flexWrap: 'wrap', fontSize: 14 }}>
                {types.map((t) => { const v = typePrice(p, t.id); return <span key={t.id} style={{ color: ds.gray }}>{t.name} <b style={{ color: v === null ? '#9B1C1C' : ds.dark }}>{v === null ? 'no price' : `${money(v)}${p.mode === 'per_hour' ? '/h' : ''}`}</b></span> })}
              </div>
              {!off && <button type="button" style={btnG} onClick={() => openPlan(p)}>Edit</button>}
            </div>))}
          {!off && <div><button type="button" style={btnG} onClick={() => openPlan(null)}>+ Add another length</button></div>}
        </>}

        {!off && others.length > 0 && data.plans.length > 0 && (
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            {others.map((p) => <button key={p.id} type="button" style={link} disabled={busy} onClick={() => copy(p.id)}>Copy these prices to {p.name}</button>)}
          </div>)}
      </div>

      <details style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: '4px 16px' }}>
        <summary style={{ minHeight: 48, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', cursor: 'pointer' }}>
          <b style={{ color: ds.dark, fontSize: 15 }}>Timing and cleaning</b>
          <span style={{ color: ds.gray, fontSize: 13.5 }}>{summary} · <span style={{ color: ds.teal, fontWeight: 700 }}>Change</span></span>
        </summary>
        <div style={{ ...grid, padding: '12px 0' }}>
          <div><label style={lab} htmlFor="ss-g">Grace before extra time (minutes)</label><input id="ss-g" style={inp} type="number" min="0" max="120" disabled={off} value={f.ss_grace_minutes} onChange={(e) => set('ss_grace_minutes', e.target.value)} /></div>
          <div><label style={lab} htmlFor="ss-c">Cleaning gap between guests (minutes)</label><input id="ss-c" style={inp} type="number" min="0" max="240" disabled={off} value={f.ss_gap_minutes} onChange={(e) => set('ss_gap_minutes', e.target.value)} /></div>
          <div><label style={lab} htmlFor="ss-r">A part hour is charged as</label>
            <select id="ss-r" style={inp} disabled={off} value={f.ss_rounding} onChange={(e) => set('ss_rounding', e.target.value)}><option value="hour">A full hour</option><option value="half">Half an hour or a full hour</option></select></div>
          <div><label style={lab} htmlFor="ss-o">Earliest start</label><input id="ss-o" style={inp} type="time" disabled={off} value={f.ss_open_time} onChange={(e) => set('ss_open_time', e.target.value)} /></div>
          <div><label style={lab} htmlFor="ss-l">Latest start</label><input id="ss-l" style={inp} type="time" disabled={off} value={f.ss_close_time} onChange={(e) => set('ss_close_time', e.target.value)} /></div>
        </div>
        <p style={note}>Leave both start times empty to sell at any time.</p>
        <div style={lab}>Sold on</div>
        <div role="group" aria-label="Days sold" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {DAYS.map((d, i) => { const on = f.ss_days.includes(i); return <button key={d} type="button" aria-pressed={on} disabled={off} style={pill(on)} onClick={() => set('ss_days', on ? f.ss_days.filter((x) => x !== i) : [...f.ss_days, i].sort())}>{d}</button> })}
        </div>
      </details>

      {err && !edit && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <label style={check}><input type="checkbox" disabled={off} checked={!!f.ss_require_id} onChange={(e) => set('ss_require_id', e.target.checked)} />Ask for ID before checking a short-stay guest in</label>
        {!off && <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {msg && <span role="status" style={{ color: ds.tealDark, fontSize: 14, fontWeight: 600 }}>{msg}</span>}
          <button type="button" style={disabled({ ...btnP, minHeight: 48, padding: '0 28px' }, busy)} disabled={busy} onClick={saveAll}>{busy ? 'Saving…' : 'Save short stays'}</button></div>}
      </div>

      {edit && (
        <Dialog title={edit.id ? 'Edit plan' : 'Add a plan'} phone={phone} width={620} onClose={() => { setEdit(null); setErr('') }}>
          <div style={{ display: 'grid', gap: 12 }}>
            {err && <div style={errBox} role="alert">{err}</div>}
            <div style={grid}>
              <div><label style={lab} htmlFor="pl-n">Plan name</label><input id="pl-n" style={inp} maxLength={60} value={form.name} placeholder="Short stay" onChange={(e) => setPlan({ name: e.target.value })} /></div>
              <div><label style={lab} htmlFor="pl-m">Priced</label>
                <select id="pl-m" style={inp} value={form.mode} onChange={(e) => setPlan({ mode: e.target.value })}><option value="fixed">One price for a set number of hours</option><option value="per_hour">A price per hour</option></select></div>
              {form.mode === 'fixed'
                ? <div><label style={lab} htmlFor="pl-h">Hours</label><input id="pl-h" style={inp} type="number" min="1" max="23" value={form.hours} onChange={(e) => setPlan({ hours: e.target.value })} /></div>
                : (<>
                  <div><label style={lab} htmlFor="pl-a">Fewest hours</label><input id="pl-a" style={inp} type="number" min="1" max="23" value={form.min_hours} onChange={(e) => setPlan({ min_hours: e.target.value })} /></div>
                  <div><label style={lab} htmlFor="pl-b">Most hours</label><input id="pl-b" style={inp} type="number" min="1" max="23" value={form.max_hours} onChange={(e) => setPlan({ max_hours: e.target.value })} /></div>
                </>)}
              <div><label style={lab} htmlFor="pl-d">Deposit (₦, optional)</label><input id="pl-d" style={inp} type="number" min="0" value={form.deposit} onChange={(e) => setPlan({ deposit: e.target.value })} /></div>
            </div>
            <div>
              <div style={lab}>{form.mode === 'per_hour' ? 'Price per hour (₦) for each room type' : 'Price (₦) for each room type'}</div>
              <p style={{ ...note, marginBottom: 8 }}>A type with no price is not offered for this plan.</p>
              <div style={grid}>
                {types.map((t) => <div key={t.id}><label style={lab} htmlFor={`pl-t-${t.id}`}>{t.name}</label><input id={`pl-t-${t.id}`} style={inp} type="number" min="0" value={form.types[t.id] ?? ''} onChange={(e) => setPlan({ types: { ...form.types, [t.id]: e.target.value } })} /></div>)}
              </div>
            </div>
            <div>
              {form.rooms.map((r, i) => (
                <div key={i} style={{ ...grid, alignItems: 'end', marginBottom: 8 }}>
                  <div><label style={lab} htmlFor={`pl-r-${i}`}>Room</label><select id={`pl-r-${i}`} style={inp} value={r.unit_id} onChange={(e) => setRoom(i, { unit_id: e.target.value })}><option value="">Choose a room</option>{units.map((u) => <option key={u.id} value={u.id}>{u.number}</option>)}</select></div>
                  <div><label style={lab} htmlFor={`pl-rp-${i}`}>Price for this room (₦)</label><input id={`pl-rp-${i}`} style={inp} type="number" min="0" value={r.price} onChange={(e) => setRoom(i, { price: e.target.value })} /></div>
                  <div><button type="button" style={btnG} onClick={() => setPlan({ rooms: form.rooms.filter((_, j) => j !== i) })}>Remove</button></div>
                </div>))}
              <button type="button" style={btnG} onClick={() => setPlan({ rooms: [...form.rooms, { unit_id: '', price: '' }] })}>Set a different price for one room</button>
            </div>
            {problem && <div style={{ color: ds.gray, fontSize: 13.5 }}>{problem}</div>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={disabled(btnP, busy || !!problem)} disabled={busy || !!problem} onClick={savePlan}>{busy ? 'Saving…' : 'Save plan'}</button>
              <button type="button" style={btnG} onClick={() => { setEdit(null); setErr('') }}>Cancel</button>
              {edit.id && <button type="button" style={{ ...btnDanger, marginLeft: 'auto' }} disabled={busy} onClick={remove}>Remove plan</button>}
            </div>
          </div>
        </Dialog>)}
    </section>
  )
}
