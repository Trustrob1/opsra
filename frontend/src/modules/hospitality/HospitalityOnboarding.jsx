/**
 * frontend/src/modules/hospitality/HospitalityOnboarding.jsx
 * HOSP-1 — the set-up wizard for a hotel or shortlet business. Progress is saved on the server after every step,
 * every step can be skipped, and "Finish" builds the property, room types, rooms and stock places (safe to repeat).
 */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import StockImport from './StockImport'   // STOCK-IMPORT-3
import { planSetupRooms } from './roomLogic'
import { getOnboarding, saveOnboarding, applyOnboarding, hospError, toKobo, toNaira } from '../../services/hospitality.service'

const STEP_NAMES = ['Your property', 'Room types', 'Room numbers', 'Kitchen and bar', 'Your team', 'Payments', 'Review']
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }
const hint = { margin: '0 0 14px', color: ds.gray, fontSize: 14 }

const blankType = () => ({ name: '', max_guests: 2, rate_naira: '', numbering: 'floor', floors: 1, per_floor: 4, prefix: '', start: 1, count: 4, first_floor: 0, floor: '' })

function toAnswers(s) {
  return {
    property: { name: s.property.name.trim(), kind: s.property.kind, city: s.property.city.trim() || null,
      address: s.property.address.trim() || null, phone: s.property.phone.trim() || null, floors: s.floors },
    room_types: s.types.filter((t) => t.name.trim()).map((t) => ({
      name: t.name.trim(), max_guests: Number(t.max_guests) || 2, base_rate_kobo: toKobo(t.rate_naira),
      ...(t.numbering === 'floor'
        ? { floors: Number(t.floors) || 0, per_floor: Number(t.per_floor) || 0, prefix: t.prefix.trim(),
          first_floor: Math.min(Number(t.first_floor) || 0, Math.max(0, s.floors.length - 1)) }
        : { prefix: t.prefix.trim(), start: Number(t.start) || 1, count: Number(t.count) || 0, floor: s.floors.includes(t.floor) ? t.floor : null }) })),
    has_kitchen: s.kitchen, has_bar: s.bar, has_minibars: s.minibars,
    team_note: s.teamNote.trim() || null,
    stock_source: s.stockSource,
  }
}

function fromAnswers(a) {
  const p = a?.property || {}
  const types = (a?.room_types || []).map((t) => ({
    name: t.name || '', max_guests: t.max_guests || 2, rate_naira: t.base_rate_kobo ? String(toNaira(t.base_rate_kobo)) : '',
    numbering: t.floors ? 'floor' : 'run', floors: t.floors || 1, per_floor: t.per_floor || 4,
    prefix: t.prefix || '', start: t.start || 1, count: t.count || 4, first_floor: t.first_floor || 0, floor: t.floor || '' }))
  return {
    property: { name: p.name || '', kind: p.kind || 'hotel', city: p.city || '', address: p.address || '', phone: p.phone || '' },
    types: types.length ? types : [blankType()],
    floors: p.floors || [],
    kitchen: !!a?.has_kitchen, bar: !!a?.has_bar, minibars: !!a?.has_minibars, teamNote: a?.team_note || '',
    stockSource: a?.stock_source === 'shared' ? 'shared' : 'own',   // BRANCHES-3b
  }
}

export default function HospitalityOnboarding({ onDone, onCancel, taken = [] }) {
  const [step, setStep] = useState(1)
  const [s, setS] = useState(fromAnswers({}))
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ready, setReady] = useState(null)        // STOCK-IMPORT-3: the set-up result, shown with the 'Stock and menu' step
  const [upload, setUpload] = useState(false)
  const [added, setAdded] = useState('')
  const [floorName, setFloorName] = useState('')

  useEffect(() => {
    let live = true
    // A finished set-up is not reopened: "Add a property" starts blank. An unfinished one carries on where it stopped.
    getOnboarding().then((o) => { if (!live) return; setS(fromAnswers(o.completed ? {} : o.answers)); setStep(o.completed ? 1 : Math.min(o.step || 1, 7)); setLoaded(true) })
      .catch((e) => { if (live) { setErr(hospError(e, 'Could not load your set-up.')); setLoaded(true) } })
    return () => { live = false }
  }, [])

  const setProp = (k, v) => setS((x) => ({ ...x, property: { ...x.property, [k]: v } }))
  const setType = (i, k, v) => setS((x) => ({ ...x, types: x.types.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }))

  const addFloor = () => {
    const n = floorName.trim()
    if (!n) return
    setS((x) => (x.floors.some((f) => f.toLowerCase() === n.toLowerCase()) ? x : { ...x, floors: [...x.floors, n] }))
    setFloorName('')
  }

  const save = async (nextStep) => {
    setBusy(true); setErr('')
    try { await saveOnboarding(nextStep, toAnswers(s)); setStep(nextStep) } catch (e) { setErr(hospError(e, 'Could not save. Please try again.')) } finally { setBusy(false) }
  }

  const finish = async () => {
    setBusy(true); setErr('')
    try { await saveOnboarding(7, toAnswers(s)); setReady(await applyOnboarding()) } catch (e) { setErr(hospError(e, 'Could not finish the set-up.')) } finally { setBusy(false) }
  }

  if (!loaded) return <div style={{ padding: 24, color: ds.gray }}><Loading icon="hotel" text="Getting your setup…" /></div>

  if (ready) {
    return (
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '8px 0 40px' }}>
        <h2 style={{ margin: '0 0 4px', color: ds.dark }}>Your property is ready</h2>
        <p style={hint}>Your rooms and stock places are set up. One more thing makes the first day easier.</p>
        <div style={card}>
          <div style={{ fontWeight: 800, color: ds.dark, fontSize: 16 }}>Stock and menu</div>
          <p style={{ ...hint, margin: '6px 0 12px' }}>
            Add your kitchen ingredients, bar drinks, room supplies, dishes and prices in one go. Pick from a list of common items, or upload a spreadsheet. You see everything before it is saved, and you can skip this and do it later from Restaurant and Bar, Stock.
          </p>
          {added && <div role="status" style={{ color: ds.tealDark, fontSize: 14, marginBottom: 10 }}>{added}</div>}
          {ready.stock_on === false && <div style={errBox} role="alert">Stock is not switched on yet. Turn it on in Inventory, Settings before adding stock.</div>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnP, minHeight: 44 }} onClick={() => setUpload(true)}>Add stock and menu</button>
            <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={onDone}>{added ? 'Go to my property' : 'Do this later'}</button>
          </div>
        </div>
        {upload && <StockImport property={{ id: ready.property_id }} phone={false} onClose={() => setUpload(false)} onDone={setAdded} />}
      </div>)
  }

  // Finishing with the name of a property you already have would add rooms to that one
  const extra = taken.length > 0   // BRANCHES-3b: a second or later property is another branch
  const nameUsed = taken.some((n) => String(n).trim().toLowerCase() === s.property.name.trim().toLowerCase())
  const needName = step === 1 && (!s.property.name.trim() || nameUsed)
  const planned = planSetupRooms(s.types.map((t) => (t.name.trim() ? t : {})), s.floors)   // the same numbers the server will make
  const totalRooms = planned.reduce((n, groups) => n + groups.reduce((m, g) => m + g.names.length, 0), 0)
  const roomsText = (g) => `${g.names.length > 1 ? `${g.names[0]} to ${g.names[g.names.length - 1]}` : g.names[0]}${g.floor ? ` on ${g.floor}` : ''}`

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '8px 0 40px' }}>
      <h2 style={{ margin: '0 0 4px', color: ds.dark }}>Set up your property</h2>
      <p style={hint}>Step {step} of 7 · {STEP_NAMES[step - 1]}. Your answers are saved as you go, and you can skip any step.</p>
      <div style={{ display: 'flex', gap: 4, marginBottom: 18 }} aria-hidden="true">
        {STEP_NAMES.map((n, i) => <div key={n} style={{ flex: 1, height: 5, borderRadius: 3, background: i < step ? ds.teal : ds.border }} />)}
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {nameUsed && <div style={errBox} role="alert">You already have a property with this name. Give the new one a different name.</div>}

      <div style={card}>
        {step === 1 && (
          <div style={grid}>
            <div><label style={lab} htmlFor="hp-name">Property name</label>
              <input id="hp-name" style={inp} maxLength={120} value={s.property.name} onChange={(e) => setProp('name', e.target.value)} /></div>
            <div><label style={lab} htmlFor="hp-kind">Type</label>
              <select id="hp-kind" style={inp} value={s.property.kind} onChange={(e) => setProp('kind', e.target.value)}>
                <option value="hotel">Hotel</option><option value="shortlet">Shortlet / apartments</option></select></div>
            <div><label style={lab} htmlFor="hp-city">City</label>
              <input id="hp-city" style={inp} maxLength={80} value={s.property.city} onChange={(e) => setProp('city', e.target.value)} /></div>
            <div><label style={lab} htmlFor="hp-phone">Phone</label>
              <input id="hp-phone" style={inp} maxLength={40} value={s.property.phone} onChange={(e) => setProp('phone', e.target.value)} /></div>
            <div style={{ gridColumn: '1 / -1' }}><label style={lab} htmlFor="hp-addr">Address</label>
              <input id="hp-addr" style={inp} maxLength={300} value={s.property.address} onChange={(e) => setProp('address', e.target.value)} /></div>
          </div>
        )}

        {step === 2 && (
          <>
            <p style={hint}>Add each kind of room or apartment you rent out, with its normal price per night. You can add special prices for holidays later.</p>
            {s.types.map((t, i) => (
              <div key={i} style={{ ...grid, padding: '10px 0', borderTop: i ? `1px solid ${ds.border}` : 'none' }}>
                <div><label style={lab} htmlFor={`rt-n-${i}`}>Name</label>
                  <input id={`rt-n-${i}`} style={inp} maxLength={80} placeholder="Deluxe, Studio, 2-bedroom…" value={t.name} onChange={(e) => setType(i, 'name', e.target.value)} /></div>
                <div><label style={lab} htmlFor={`rt-g-${i}`}>Sleeps</label>
                  <input id={`rt-g-${i}`} style={inp} type="number" min="1" max="50" value={t.max_guests} onChange={(e) => setType(i, 'max_guests', e.target.value)} /></div>
                <div><label style={lab} htmlFor={`rt-r-${i}`}>Price per night (₦)</label>
                  <input id={`rt-r-${i}`} style={inp} type="number" min="0" value={t.rate_naira} onChange={(e) => setType(i, 'rate_naira', e.target.value)} /></div>
                {s.types.length > 1 && (
                  <div style={{ alignSelf: 'end' }}><button type="button" style={btnG} onClick={() => setS((x) => ({ ...x, types: x.types.filter((_, j) => j !== i) }))}>Remove</button></div>)}
              </div>
            ))}
            {s.types.length < 30 && <button type="button" style={btnG} onClick={() => setS((x) => ({ ...x, types: [...x.types, blankType()] }))}>Add another type</button>}
          </>
        )}

        {step === 3 && (
          <>
            <p style={hint}>How many rooms of each type, and how are they numbered? Numbers carry on from one type to the next.</p>
            <div style={{ paddingBottom: 14, marginBottom: 4, borderBottom: `1px solid ${ds.border}` }}>
              <label style={lab} htmlFor="hp-floor">Floor names (optional), lowest first</label>
              {s.floors.length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  {s.floors.map((f) => (
                    <button key={f} type="button" style={btnG} aria-label={`Remove ${f}`} onClick={() => setS((x) => ({ ...x, floors: x.floors.filter((y) => y !== f) }))}>{f} ✕</button>))}
                </div>)}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input id="hp-floor" style={{ ...inp, flex: '1 1 200px', maxWidth: 300 }} maxLength={20} placeholder="Ground Floor, 1st Floor…" value={floorName}
                  onChange={(e) => setFloorName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addFloor() }} />
                <button type="button" style={disabled(btnG, !floorName.trim())} disabled={!floorName.trim()} onClick={addFloor}>Add floor</button>
              </div>
            </div>
            {s.types.filter((t) => t.name.trim()).length === 0 && <p style={hint}>Add a room type in the last step first, or skip this step.</p>}
            {s.types.map((t, i) => t.name.trim() && (
              <div key={i} style={{ padding: '10px 0', borderTop: i ? `1px solid ${ds.border}` : 'none' }}>
                <strong style={{ color: ds.dark }}>{t.name}</strong>
                <div style={{ ...grid, marginTop: 8 }}>
                  <div><label style={lab} htmlFor={`rn-m-${i}`}>Numbering</label>
                    <select id={`rn-m-${i}`} style={inp} value={t.numbering} onChange={(e) => setType(i, 'numbering', e.target.value)}>
                      <option value="floor">By floor (101, 102… 201, 202…)</option><option value="run">Running numbers (A1, A2…)</option></select></div>
                  {s.floors.length > 0 && (
                    <div><label style={lab} htmlFor={`rn-on-${i}`}>{t.numbering === 'floor' ? 'Starts on' : 'Floor'}</label>
                      {t.numbering === 'floor' ? (
                        <select id={`rn-on-${i}`} style={inp} value={Math.min(t.first_floor, s.floors.length - 1)} onChange={(e) => setType(i, 'first_floor', Number(e.target.value))}>
                          {s.floors.map((f, n) => <option key={f} value={n}>{f}</option>)}</select>
                      ) : (
                        <select id={`rn-on-${i}`} style={inp} value={s.floors.includes(t.floor) ? t.floor : ''} onChange={(e) => setType(i, 'floor', e.target.value)}>
                          <option value="">Not set</option>{s.floors.map((f) => <option key={f} value={f}>{f}</option>)}</select>
                      )}
                    </div>)}
                  {t.numbering === 'floor' ? (
                    <>
                      <div><label style={lab} htmlFor={`rn-f-${i}`}>Floors</label>
                        <input id={`rn-f-${i}`} style={inp} type="number" min="0" max="99" value={t.floors} onChange={(e) => setType(i, 'floors', e.target.value)} /></div>
                      <div><label style={lab} htmlFor={`rn-p-${i}`}>Rooms per floor</label>
                        <input id={`rn-p-${i}`} style={inp} type="number" min="0" max="99" value={t.per_floor} onChange={(e) => setType(i, 'per_floor', e.target.value)} /></div>
                    </>
                  ) : (
                    <>
                      <div><label style={lab} htmlFor={`rn-x-${i}`}>Letters before the number</label>
                        <input id={`rn-x-${i}`} style={inp} maxLength={10} value={t.prefix} onChange={(e) => setType(i, 'prefix', e.target.value)} /></div>
                      <div><label style={lab} htmlFor={`rn-s-${i}`}>Start at</label>
                        <input id={`rn-s-${i}`} style={inp} type="number" min="0" value={t.start} onChange={(e) => setType(i, 'start', e.target.value)} /></div>
                      <div><label style={lab} htmlFor={`rn-c-${i}`}>How many</label>
                        <input id={`rn-c-${i}`} style={inp} type="number" min="0" max="500" value={t.count} onChange={(e) => setType(i, 'count', e.target.value)} /></div>
                    </>
                  )}
                </div>
                {planned[i]?.length > 0 && <p style={{ ...hint, margin: '8px 0 0' }}>Rooms {planned[i].map(roomsText).join(', ')}.</p>}
              </div>
            ))}
            <p style={{ ...hint, margin: '12px 0 0' }}>That makes {totalRooms} room{totalRooms === 1 ? '' : 's'} in total.</p>
          </>
        )}

        {step === 4 && (
          <>
            {extra && (
              <fieldset style={{ border: 0, padding: 0, margin: '0 0 16px' }}>
                <legend style={{ ...lab, marginBottom: 6 }}>How does this branch get its stock?</legend>
                {[['own', 'It keeps its own stock', 'It gets its own store. Use this for a branch that buys and stores for itself, for example in another city.'],
                  ['shared', 'It is supplied from a shared store', 'No store of its own. You send stock to it from your main store, which all branches can see.']].map(([v, title, more]) => (
                  <label key={v} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '6px 0', cursor: 'pointer', color: ds.dark }}>
                    <input type="radio" name="stock-source" checked={s.stockSource === v} onChange={() => setS((x) => ({ ...x, stockSource: v }))} style={{ marginTop: 3 }} />
                    <span><span style={{ fontSize: 15 }}>{title}</span><span style={{ ...hint, display: 'block', margin: 0 }}>{more}</span></span>
                  </label>
                ))}
              </fieldset>
            )}
            <p style={hint}>{extra
              ? 'This branch gets its own stock place for each one you tick, plus a Linen room. Its staff do not see other branches\u2019 stock.'
              : 'We create a stock place for each one you tick, plus a Main store and a Linen room. You can add more in Inventory later.'}</p>
            {[['kitchen', 'Kitchen / restaurant'], ['bar', 'Bar'], ['minibars', 'Mini-bars in the rooms']].map(([k, label]) => (
              <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, fontSize: 15, color: ds.dark }}>
                <input type="checkbox" checked={s[k]} onChange={(e) => setS((x) => ({ ...x, [k]: e.target.checked }))} />{label}
              </label>
            ))}
          </>
        )}

        {step === 5 && (
          <>
            <p style={hint}>Add your front desk, housekeeping and kitchen staff from Admin Dashboard › Team after this set-up, and pick the role that fits each person. Write down who you plan to add, if you like.</p>
            <label style={lab} htmlFor="tm-note">Notes (optional)</label>
            <textarea id="tm-note" style={{ ...inp, minHeight: 90 }} maxLength={1000} value={s.teamNote} onChange={(e) => setS((x) => ({ ...x, teamNote: e.target.value }))} />
          </>
        )}

        {step === 6 && (
          <p style={{ ...hint, margin: 0 }}>Guests will pay through your existing Opsra payment connection (Paystack). If it is not connected yet, open Billing or the Admin Dashboard after the set-up. Nothing to do here.</p>
        )}

        {step === 7 && (
          <>
            <p style={hint}>Here is what we will create. You can change everything afterwards.</p>
            <ul style={{ margin: 0, paddingLeft: 20, color: ds.dark, fontSize: 15, lineHeight: 1.7 }}>
              <li>{s.property.name.trim() || 'Your property'} ({s.property.kind === 'hotel' ? 'hotel' : 'shortlet'})</li>
              <li>{s.types.filter((t) => t.name.trim()).length} room type{s.types.filter((t) => t.name.trim()).length === 1 ? '' : 's'}, {totalRooms} room{totalRooms === 1 ? '' : 's'}</li>
              {s.floors.length > 0 && <li>Floors: {s.floors.join(', ')}</li>}
              <li>Stock places{extra ? ' for this branch' : ''}: {[!(extra && s.stockSource === 'shared') && 'Main store', 'Linen room', s.kitchen && 'Kitchen', s.bar && 'Bar', s.minibars && 'Mini-bars'].filter(Boolean).join(', ')}</li>
              {extra && s.stockSource === 'shared' && <li>Restocked from your shared main store</li>}
            </ul>
          </>
        )}
      </div>

      <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', marginTop: 16, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 10 }}>
          {onCancel && <button type="button" style={btnG} disabled={busy} onClick={onCancel}>Cancel</button>}
          {step > 1 && <button type="button" style={btnG} disabled={busy} onClick={() => save(step - 1)}>Back</button>}
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {step > 1 && step < 7 && <button type="button" style={btnG} disabled={busy} onClick={() => save(step + 1)}>Skip this step</button>}
          {step < 7
            ? <button type="button" style={disabled(btnP, busy || needName)} disabled={busy || needName} onClick={() => save(step + 1)}>Save and continue</button>
            : <button type="button" style={disabled(btnP, busy || !s.property.name.trim() || nameUsed)} disabled={busy || !s.property.name.trim() || nameUsed} onClick={finish}>{busy ? 'Setting up…' : 'Finish set-up'}</button>}
        </div>
      </div>
    </div>
  )
}
