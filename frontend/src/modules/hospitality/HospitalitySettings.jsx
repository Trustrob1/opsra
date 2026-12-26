/**
 * frontend/src/modules/hospitality/HospitalitySettings.jsx
 * HOSP-1 — Settings › Hospitality, per property: times, tax and service charges, deposit and cancellation,
 * same-day online bookings, when kitchen and bar stock is deducted, and the optional guest-ID switches.
 * The business decides every one of these; defaults are filled in.
 */
import CautionSettings from './CautionSettings'   // CAUTION-1
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getHospSettings, saveHospSettings, getHousekeeping, hospError, toKobo, toNaira } from '../../services/hospitality.service'
import { getLocations } from '../../services/inventory.service'
import SupplyLines from './SupplyLines'
import LongStaySettings from './LongStaySettings'       // LONG-STAY-1
import ShortStaySettings from './ShortStaySettings'     // SHORT-STAY-2

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, alignItems: 'end' }
const h = { margin: '0 0 12px', fontSize: 16, color: ds.dark }
// SHORT-STAY-3: every tick box and choice on this page has the same size and colour.
const CSS = '.hs-page input[type=checkbox],.hs-page input[type=radio]{width:18px;height:18px;accent-color:#2467E3;flex:0 0 auto;margin:0;cursor:pointer}.hs-page summary::-webkit-details-marker{display:none}'
const note = { margin: '0 0 12px', color: ds.gray, fontSize: 13.5 }
const check = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, fontSize: 15, color: ds.dark }

function toForm(s, labels = {}) {
  return {
    ...s,
    hk_default_supplies: (s.hk_default_supplies || []).map((x) => ({ ...x, quantity: String(x.quantity), label: labels[`${x.product_id}|${x.variant || ''}`] || 'Item' })),
    deposit_value: s.deposit_type === 'fixed' ? String(toNaira(s.deposit_value)) : String(s.deposit_value ?? 0),
    charge_lines: (s.charge_lines || []).map((c) => ({ ...c, percent: String(c.percent) })),
    staff_discount_limit_pct: String(s.staff_discount_limit_pct ?? 0),
    payment_message_template: s.payment_message_template || '',
    late_minutes_kitchen: String(s.late_minutes_kitchen ?? 15),
    late_minutes_bar: String(s.late_minutes_bar ?? 15),
  }
}

export default function HospitalitySettings({ property, canManage }) {
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [locs, setLocs] = useState([])
  const [supplyItems, setSupplyItems] = useState([])

  useEffect(() => {
    let live = true
    getLocations().then((r) => { if (live) setLocs((r?.locations || []).filter((l) => l.is_active !== false && (!l.property_id || l.property_id === property.id))) }).catch(() => {})
    // DB-INDEX-3: show the form as soon as the settings arrive; the (slow) housekeeping board is only needed for
    // supply item names, so it fills those in afterwards without touching anything the person has already typed.
    getHospSettings(property.id).then((s) => { if (live) setF(toForm(s, {})) }).catch((e) => { if (live) setErr(hospError(e)) })
    getHousekeeping(property.id).then((b) => {
      if (!live) return
      const labels = {}
      ;(b?.supplies?.defaults || []).forEach((x) => { labels[`${x.product_id}|${x.variant || ''}`] = x.label })
      setSupplyItems(b?.supplies?.items || [])
      setF((cur) => (cur ? { ...cur, hk_default_supplies: (cur.hk_default_supplies || []).map((x) => (x.label === 'Item' ? { ...x, label: labels[`${x.product_id}|${x.variant || ''}`] || x.label } : x)) } : cur))
    }).catch(() => {})
    return () => { live = false }
  }, [property.id])

  if (!f) return err ? <div style={errBox} role="alert">{err}</div> : <div style={{ padding: 24, color: ds.gray }}><Loading icon="hotel" text="Getting your settings…" /></div>

  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setMsg('') }
  const setLine = (i, k, v) => set('charge_lines', f.charge_lines.map((c, j) => (j === i ? { ...c, [k]: v } : c)))

  const save = async () => {
    setBusy(true); setErr(''); setMsg('')
    try {
      const body = {
        check_in_time: f.check_in_time, check_out_time: f.check_out_time,
        charge_lines: f.charge_lines.map((c) => ({ name: c.name.trim(), percent: Number(c.percent) || 0, applies_to: c.applies_to, inclusive: !!c.inclusive })),
        deposit_required: f.deposit_required, deposit_type: f.deposit_type,
        deposit_value: f.deposit_type === 'fixed' ? toKobo(f.deposit_value) : Math.round(Number(f.deposit_value) || 0),
        cancel_cutoff_hours: Math.round(Number(f.cancel_cutoff_hours) || 0), refund_rule: f.refund_rule,
        same_day_online: f.same_day_online, stock_deduct_on: f.stock_deduct_on, kitchen_screen: f.kitchen_screen !== false, hk_block_checkin: f.hk_block_checkin !== false,
        id_details_enabled: f.id_details_enabled, id_photo_enabled: f.id_details_enabled && f.id_photo_enabled,
        id_photo_retention_days: Math.round(Number(f.id_photo_retention_days) || 90),
        hk_requires_inspection: f.hk_requires_inspection !== false,
        staff_discount_limit_pct: Math.min(100, Math.max(0, Number(f.staff_discount_limit_pct) || 0)),
        payment_message_template: (f.payment_message_template || '').trim() || null,
        hk_stock_location_id: f.hk_stock_location_id || null,
        kitchen_stock_location_id: f.kitchen_stock_location_id || null,
        bar_stock_location_id: f.bar_stock_location_id || null,
        store_stock_location_id: f.store_stock_location_id || null,
        late_minutes_kitchen: Math.min(240, Math.max(1, Math.round(Number(f.late_minutes_kitchen) || 15))),   // LIVE-1
        late_minutes_bar: Math.min(240, Math.max(1, Math.round(Number(f.late_minutes_bar) || 15))),
        hk_default_supplies: (f.hk_default_supplies || []).filter((s) => Number(s.quantity) > 0).map((s) => ({ product_id: s.product_id, variant: s.variant || '', quantity: Number(s.quantity) })),
      }
      const keep = {}
      ;(f.hk_default_supplies || []).forEach((x) => { keep[`${x.product_id}|${x.variant || ''}`] = x.label })
      setF(toForm(await saveHospSettings(property.id, body), keep))
      setMsg('Saved.')
    } catch (e) { setErr(hospError(e, 'Could not save the settings.')) } finally { setBusy(false) }
  }

  const off = !canManage
  return (
    <div className="hs-page" style={{ display: 'grid', gap: 16, maxWidth: 960, fontFamily: ds.fontDm }}>
      <style>{CSS}</style>
      {err && <div style={errBox} role="alert">{err}</div>}
      {off && <p style={note}>Only the owner, an admin or a manager can change these.</p>}

      <section style={card} aria-label="Check-in and check-out">
        <h3 style={h}>Check-in and check-out</h3>
        <div style={grid}>
          <div><label style={lab} htmlFor="hs-in">Check-in from</label>
            <input id="hs-in" style={inp} type="time" disabled={off} value={f.check_in_time} onChange={(e) => set('check_in_time', e.target.value)} /></div>
          <div><label style={lab} htmlFor="hs-out">Check-out by</label>
            <input id="hs-out" style={inp} type="time" disabled={off} value={f.check_out_time} onChange={(e) => set('check_out_time', e.target.value)} /></div>
        </div>
      </section>

      <ShortStaySettings property={property} canManage={canManage} />

      <LongStaySettings property={property} />

      <section style={card} aria-label="Taxes and service charges">
        <h3 style={h}>Tax and service charge</h3>
        <p style={note}>Add any charge you put on a bill, like VAT or a service charge. Leave empty if you charge none.</p>
        {f.charge_lines.map((c, i) => (
          <div key={i} style={{ ...grid, alignItems: 'end', padding: '8px 0' }}>
            <div><label style={lab} htmlFor={`cl-n-${i}`}>Name</label>
              <input id={`cl-n-${i}`} style={inp} maxLength={40} disabled={off} value={c.name} onChange={(e) => setLine(i, 'name', e.target.value)} /></div>
            <div><label style={lab} htmlFor={`cl-p-${i}`}>Percent (%)</label>
              <input id={`cl-p-${i}`} style={inp} type="number" min="0" max="100" step="0.1" disabled={off} value={c.percent} onChange={(e) => setLine(i, 'percent', e.target.value)} /></div>
            <div><label style={lab} htmlFor={`cl-a-${i}`}>Applies to</label>
              <select id={`cl-a-${i}`} style={inp} disabled={off} value={c.applies_to} onChange={(e) => setLine(i, 'applies_to', e.target.value)}>
                <option value="all">Everything</option><option value="room">Rooms</option><option value="food">Food</option><option value="drinks">Drinks</option></select></div>
            <label style={check}><input type="checkbox" disabled={off} checked={!!c.inclusive} onChange={(e) => setLine(i, 'inclusive', e.target.checked)} />Already in the price</label>
            {!off && <div><button type="button" style={btnG} onClick={() => set('charge_lines', f.charge_lines.filter((_, j) => j !== i))}>Remove</button></div>}
          </div>
        ))}
        {!off && f.charge_lines.length < 10 && (
          <button type="button" style={btnG} onClick={() => set('charge_lines', [...f.charge_lines, { name: '', percent: '', applies_to: 'all', inclusive: false }])}>Add a charge</button>)}
      </section>

      <CautionSettings property={property} />

      <section style={card} aria-label="Deposit and cancellation">
        <h3 style={h}>Booking deposit (part payment) and cancellation</h3>
        <label style={check}><input type="checkbox" disabled={off} checked={f.deposit_required} onChange={(e) => set('deposit_required', e.target.checked)} />Ask for a part payment when a booking is made</label>
        {f.deposit_required && (
          <div style={{ ...grid, marginTop: 8 }}>
            <div><label style={lab} htmlFor="hs-dt">Deposit is</label>
              <select id="hs-dt" style={inp} disabled={off} value={f.deposit_type} onChange={(e) => set('deposit_type', e.target.value)}>
                <option value="percent">A percentage of the stay</option><option value="fixed">A fixed amount</option><option value="first_night">The first night</option></select></div>
            {f.deposit_type !== 'first_night' && (
              <div><label style={lab} htmlFor="hs-dv">{f.deposit_type === 'fixed' ? 'Amount (₦)' : 'Percent (%)'}</label>
                <input id="hs-dv" style={inp} type="number" min="0" disabled={off} value={f.deposit_value} onChange={(e) => set('deposit_value', e.target.value)} /></div>)}
          </div>
        )}
        <div style={{ ...grid, marginTop: 12 }}>
          <div><label style={lab} htmlFor="hs-co">Free cancellation until (hours before check-in)</label>
            <input id="hs-co" style={inp} type="number" min="0" max="720" disabled={off} value={f.cancel_cutoff_hours} onChange={(e) => set('cancel_cutoff_hours', e.target.value)} /></div>
          <div><label style={lab} htmlFor="hs-rf">If the guest cancels</label>
            <select id="hs-rf" style={inp} disabled={off} value={f.refund_rule} onChange={(e) => set('refund_rule', e.target.value)}>
              <option value="full_before_cutoff">Full refund before the cut-off</option><option value="deposit_kept">We keep the deposit</option><option value="no_refund">No refund</option></select></div>
        </div>
      </section>

      <section style={card} aria-label="Room cleaning">
        <h3 style={h}>Room cleaning</h3>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, fontWeight: 700, color: ds.dark }}>
          <input type="checkbox" style={{ width: 22, height: 22, flex: 'none' }} disabled={off} checked={f.hk_block_checkin !== false} onChange={(e) => set('hk_block_checkin', e.target.checked)} />
          A room must be marked clean before check-in
        </label>
        <p style={note}>Turn this off if you don’t use housekeeping. A guest can then be checked into a room still marked dirty.</p>
      </section>

      <section style={card} aria-label="Kitchen screen">
        <h3 style={h}>Kitchen screen</h3>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, fontWeight: 700, color: ds.dark }}>
          <input type="checkbox" style={{ width: 22, height: 22, flex: 'none' }} disabled={off} checked={f.kitchen_screen !== false} onChange={(e) => set('kitchen_screen', e.target.checked)} />
          Send orders to a kitchen screen
        </label>
        <p style={note}>Turn this off if nobody in the kitchen or bar watches a screen. The front desk then just takes payment, or chooses Pay later. Stock and reports work the same.</p>
      </section>

      <section style={card} aria-label="Staff discounts">
        <h3 style={h}>Staff discounts</h3>
        <p style={note}>The most front desk staff can take off a booking, or a food and drink order, without asking, as a percentage of the price. Anything bigger goes to a manager to approve. Managers are not limited. Set 0 so every discount needs approval.</p>
        <div style={{ maxWidth: 220 }}><label style={lab} htmlFor="hs-sd">Staff discount limit (%)</label>
          <input id="hs-sd" style={inp} type="number" min="0" max="100" step="0.5" disabled={off} value={f.staff_discount_limit_pct} onChange={(e) => set('staff_discount_limit_pct', e.target.value)} /></div>
      </section>

      <section style={card} aria-label="Payment message to guests">
        <h3 style={h}>Message sent to guests who pay for their own room</h3>
        <p style={note}>Leave this empty to use Opsra's standard message. To write your own, use these words and Opsra fills them in for each guest: {'{first_name}'} {'{hotel}'} {'{room}'} {'{dates}'} {'{amount}'} {'{pay_to}'} {'{deadline}'}. The front desk can still change the message before sending it.</p>
        <label style={lab} htmlFor="hs-pm">Your message</label>
        <textarea id="hs-pm" style={{ ...inp, minHeight: 110, height: 'auto', padding: '10px 12px', resize: 'vertical' }} maxLength={1000} disabled={off} value={f.payment_message_template}
          placeholder="Hello {first_name}, your room at {hotel} ({room}, {dates}) is held. Please pay {amount}. {pay_to} {deadline}" onChange={(e) => set('payment_message_template', e.target.value)} />
      </section>

      <section style={card} aria-label="Online bookings">
        <h3 style={h}>Same-day online bookings</h3>
        <label style={lab} htmlFor="hs-web">A guest booking on the website for today</label>
        <select id="hs-web" style={{ ...inp, maxWidth: 460 }} disabled={off} value={f.same_day_online} onChange={(e) => set('same_day_online', e.target.value)}>
          <option value="off">Not allowed</option><option value="ready_by_arrival">Only rooms that will be ready by their arrival</option><option value="always">Always allowed</option></select>
      </section>

      <section style={card} aria-label="Kitchen and bar stock">
        <h3 style={h}>When food and drink stock goes down</h3>
        <div style={grid}>
          {[['kitchen', 'Kitchen'], ['bar', 'Bar']].map(([k, label]) => (
            <div key={k}><label style={lab} htmlFor={`sd-${k}`}>{label}</label>
              <select id={`sd-${k}`} style={inp} disabled={off} value={f.stock_deduct_on?.[k] || 'sent'}
                onChange={(e) => set('stock_deduct_on', { ...f.stock_deduct_on, [k]: e.target.value })}>
                <option value="sent">When the order is sent</option><option value="paid">When the order is paid</option></select></div>
          ))}
        </div>
      </section>

      <section style={card} aria-label="Restaurant and bar stock">
        <h3 style={h}>Restaurant &amp; Bar stock</h3>
        <p style={note}>Which stock places you use. Ingredients are taken from the kitchen when recipes are used. Drinks and shop items come off the place they are sold from.</p>
        <div style={grid}>
          <div><label style={lab} htmlFor="hs-kit">Kitchen stock comes from</label>
            <select id="hs-kit" style={inp} disabled={off} value={f.kitchen_stock_location_id || ''} onChange={(e) => set('kitchen_stock_location_id', e.target.value || null)}>
              <option value="">Not set</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
          <div><label style={lab} htmlFor="hs-bar">Drinks and shop items are sold from</label>
            <select id="hs-bar" style={inp} disabled={off} value={f.bar_stock_location_id || ''} onChange={(e) => set('bar_stock_location_id', e.target.value || null)}>
              <option value="">Not set</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
          <div><label style={lab} htmlFor="hs-store">Main store (deliveries arrive here first)</label>
            <select id="hs-store" style={inp} disabled={off} value={f.store_stock_location_id || ''} onChange={(e) => set('store_stock_location_id', e.target.value || null)}>
              <option value="">Not set</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
        </div>
      </section>

      <section style={card} aria-label="Late orders">
        <h3 style={h}>Late orders</h3>
        <p style={note}>On Kitchen & bar, an order turns red when something in it has waited this many minutes since it was sent.</p>
        <div style={grid}>
          <div><label style={lab} htmlFor="hs-late-k">Kitchen: late after (minutes)</label>
            <input id="hs-late-k" style={inp} type="number" min="1" max="240" disabled={off} value={f.late_minutes_kitchen} onChange={(e) => set('late_minutes_kitchen', e.target.value)} /></div>
          <div><label style={lab} htmlFor="hs-late-b">Bar: late after (minutes)</label>
            <input id="hs-late-b" style={inp} type="number" min="1" max="240" disabled={off} value={f.late_minutes_bar} onChange={(e) => set('late_minutes_bar', e.target.value)} /></div>
        </div>
      </section>

      <section style={card} aria-label="Housekeeping">
        <h3 style={h}>Housekeeping</h3>
        <p style={note}>After a cleaner finishes a room, it can wait for a supervisor to check it before it counts as clean.</p>
        <label style={check}><input type="checkbox" disabled={off} checked={f.hk_requires_inspection !== false} onChange={(e) => set('hk_requires_inspection', e.target.checked)} />A supervisor checks each room before it is marked clean</label>
        <div style={{ maxWidth: 360, marginTop: 12 }}><label style={lab} htmlFor="hs-hkloc">Cleaning supplies come from</label>
          <select id="hs-hkloc" style={inp} disabled={off} value={f.hk_stock_location_id || ''} onChange={(e) => set('hk_stock_location_id', e.target.value || null)}>
            <option value="">Not tracked</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
        {f.hk_stock_location_id && (
          <div style={{ marginTop: 12 }}>
            <div style={lab}>Usual supplies for one room</div>
            <p style={note}>Cleaners see these when they finish a room and can change the amounts. They are taken out of that stock place.</p>
            <SupplyLines lines={f.hk_default_supplies || []} options={supplyItems} disabled={off} onChange={(v) => set('hk_default_supplies', v)} />
          </div>)}
      </section>

      <section style={card} aria-label="Guest ID">
        <h3 style={h}>Guest ID (optional)</h3>
        <p style={note}>Both are off unless you turn them on. A photo of the ID is deleted automatically after the days you choose.</p>
        <label style={check}><input type="checkbox" disabled={off} checked={f.id_details_enabled} onChange={(e) => set('id_details_enabled', e.target.checked)} />Record the guest&apos;s ID type and number</label>
        <label style={check}><input type="checkbox" disabled={off || !f.id_details_enabled} checked={f.id_details_enabled && f.id_photo_enabled} onChange={(e) => set('id_photo_enabled', e.target.checked)} />Also keep a photo of the ID</label>
        {f.id_details_enabled && f.id_photo_enabled && (
          <div style={{ maxWidth: 260, marginTop: 8 }}><label style={lab} htmlFor="hs-ret">Delete the photo after (days)</label>
            <input id="hs-ret" style={inp} type="number" min="1" max="3650" disabled={off} value={f.id_photo_retention_days} onChange={(e) => set('id_photo_retention_days', e.target.value)} /></div>)}
      </section>

      {!off && (
        <div style={{ ...card, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <span style={{ marginRight: 'auto', color: ds.gray, fontSize: 13.5 }}>Saves everything on this page except short stays, which have their own button.</span>
          <button type="button" style={disabled({ ...btnP, minHeight: 48, padding: '0 28px' }, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save settings'}</button>
          {msg && <span role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</span>}
        </div>
      )}
    </div>
  )
}
