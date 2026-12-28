/**
 * frontend/src/modules/hotelsignup/RulesEditor.jsx
 * HOTEL-SETUP-GAPS-1: the Rules step of set-up. The usual answers are already chosen; only what differs is changed.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp } from '../inventory/stockUi'
import { RULE_KEYS, nairaText, toKoboOrNull } from '../../utils/setupPlan'

const PART = [['', 'Not required'], ['percent', 'A percentage'], ['fixed', 'A fixed amount'], ['first_night', 'The first night']]
const CANCEL = [['0', 'Until arrival'], ['24', '24 hours before check-in'], ['48', '48 hours before check-in'], ['72', '3 days before check-in'], ['168', '7 days before check-in']]
const REFUND = [['full_before_cutoff', 'Full refund'], ['deposit_kept', 'We keep the part payment'], ['no_refund', 'No refund']]
const GUEST_ID = [['', 'No'], ['number', 'ID type and number'], ['photo', 'Number and photo']]
const STAYOVER = [['0', 'No'], ['1', 'Every day'], ['2', 'Every 2 days']]

const label = (list, id) => (list.find(([k]) => k === String(id ?? '')) || list[0])[1]
const money = (text) => { const k = toKoboOrNull(text); return k ? `₦${nairaText(k)}` : null }
const yes = (v) => (v ? 'Yes' : 'No')

/** The Rules section as two columns, for reading. null = still to be filled in. */
export function rulesRows(b, hasKitchen) {
  const charges = [b.vat_pct && `VAT ${b.vat_pct}%`, b.service_pct && `Service charge ${b.service_pct}%`].filter(Boolean).join(', ')
  const part = b.part_type === 'percent' ? (b.part_pct ? `${b.part_pct}%` : null) : b.part_type === 'fixed' ? (b.part_kobo ? `₦${nairaText(b.part_kobo)}` : null) : label(PART, b.part_type)
  const hours = CANCEL.find(([k]) => k === String(b.cancel_hours ?? 24))
  return [
    ['Front desk discount without approval', b.discount_limit_pct === null ? null : `${b.discount_limit_pct}%`],
    ['Rooms must be clean before check-in', yes(b.require_clean)],
    ['A supervisor inspects each cleaned room', yes(b.inspect)],
    ['VAT or service charge', b.charges ? (charges ? `${charges}${b.charges_inclusive ? ', already in your prices' : ''}` : null) : 'None'],
    ['Short stays', b.short_stay ? (b.ss_price_kobo ? `₦${nairaText(b.ss_price_kobo)} for ${b.ss_hours || 2} hours` : null) : 'No'],
    ['Part payment when booking', part],
    ['Free cancellation until', hours ? hours[1] : `${b.cancel_hours} hours before check-in`],
    ['If the guest cancels in time', label(REFUND, b.refund_rule)],
    ...(hasKitchen ? [['Kitchen and bar orders on a screen', yes(b.kitchen_screen !== false)]] : []),
    ['Guest’s ID', label(GUEST_ID, b.guest_id)],
    ['Cleaning while a guest is staying', label(STAYOVER, b.stayover_days || 0)],
  ]
}

const style = { ...inp, minHeight: 46, width: '100%', boxSizing: 'border-box', fontSize: 16 }

function Pick({ id, title, value, options, onChange }) {
  const list = options.some(([k]) => k === String(value ?? '')) ? options : [...options, [String(value), `${value}`]]
  return (
    <div style={{ minWidth: 0 }}>
      <label style={lab} htmlFor={id}>{title}</label>
      <select id={id} style={style} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>{list.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    </div>)
}

function Type({ id, title, value, onChange, placeholder, warn, decimal = true }) {
  return (
    <div style={{ minWidth: 0 }}>
      <label style={lab} htmlFor={id}>{title}</label>
      <input id={id} style={{ ...style, ...(warn ? { border: '2px solid #8A5300' } : {}) }} inputMode={decimal ? 'decimal' : 'numeric'} placeholder={placeholder} value={value || ''} onChange={(e) => onChange(e.target.value)} />
    </div>)
}

function YesNo({ title, sub, value, onChange, yesText = 'Yes', noText = 'No', noFirst = true }) {
  const buttons = [[false, noText], [true, yesText]]
  return (
    <div role="group" aria-label={title} style={{ marginBottom: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 15, color: ds.dark }}>{title}</div>
      {sub && <div style={{ fontSize: 14, color: ds.gray }}>{sub}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {(noFirst ? buttons : [...buttons].reverse()).map(([v, text]) => (
          <button key={text} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
            style={{ minHeight: 44, padding: '0 18px', borderRadius: 10, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, fontWeight: 700,
              border: `1px solid ${value === v ? ds.teal : ds.border}`, background: value === v ? ds.mint : '#fff', color: ds.dark }}>{text}</button>))}
      </div>
    </div>)
}

function Tick({ checked, onChange, children }) {
  return (
    <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, cursor: 'pointer', fontSize: 15, color: ds.dark }}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 20, height: 20, flex: '0 0 auto' }} />
      <span>{children}</span>
    </label>)
}

export default function RulesEditor({ branch, others, names, phone, onPatch, onCopy, children }) {
  const [copy, setCopy] = useState(false)
  const nameOf = (id) => (names.find(([k]) => k === id) || [])[1]
  const otherNames = others.map((b) => nameOf(b.id)).join(' and ')
  // while "use these answers too" is ticked, every change goes to the other branches as well
  const set = (values) => { onPatch(values); if (copy) onCopy(others.map((b) => b.id), values) }
  const put = (k) => (v) => set({ [k]: v })
  const toggleCopy = (on) => {
    setCopy(on)
    if (on) onCopy(others.map((b) => b.id), Object.fromEntries(RULE_KEYS.map((k) => [k, branch[k]])))
  }
  const grid = { display: 'grid', gridTemplateColumns: phone ? '1fr' : 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }
  const box = { ...card, marginBottom: 12 }
  const h = { margin: '0 0 10px', fontSize: 16, color: ds.dark }
  return (
    <div style={{ marginBottom: 14 }}>
      <p style={{ margin: '0 0 12px', fontSize: 14, color: ds.gray }}>The usual answers are already chosen. Change only what is different for your hotel.</p>
      <section style={box}>
        <h3 style={h}>Front desk and rooms</h3>
        <div style={{ maxWidth: phone ? 'none' : 360, marginBottom: 8 }}>
          <Type id="sp-rules-discount" title="Biggest discount without approval (%)" placeholder="0 for none" value={branch.discount_limit_pct}
            warn={!String(branch.discount_limit_pct).trim()} onChange={put('discount_limit_pct')} />
        </div>
        <Tick checked={branch.require_clean} onChange={put('require_clean')}>A room must be clean before check-in</Tick>
        <Tick checked={branch.inspect} onChange={put('inspect')}>A supervisor checks each cleaned room</Tick>
      </section>

      <section style={box}>
        <YesNo title="Do you add VAT or a service charge to bills?" value={!!branch.charges} onChange={put('charges')} />
        {branch.charges && (
          <>
            <div style={grid}>
              <Type id="sp-rules-vat" title="VAT (%)" placeholder="Leave empty if none" value={branch.vat_pct} onChange={put('vat_pct')} />
              <Type id="sp-rules-service" title="Service charge (%)" placeholder="Leave empty if none" value={branch.service_pct} onChange={put('service_pct')} />
            </div>
            <Tick checked={branch.charges_inclusive} onChange={put('charges_inclusive')}>Already included in my prices</Tick>
          </>)}
      </section>

      <section style={box}>
        <YesNo title="Do you sell rooms by the hour?" sub="Called short stays." value={!!branch.short_stay} onChange={put('short_stay')} />
        {branch.short_stay && (
          <div style={grid}>
            <Type id="sp-rules-ss-hours" title="Hours in the basic price" decimal={false} value={branch.ss_hours} onChange={put('ss_hours')} />
            <Type id="sp-rules-ss-price" title="Price for those hours (₦)" placeholder="Add a price" warn={!money(branch.ss_price_kobo)} value={branch.ss_price_kobo} onChange={put('ss_price_kobo')} />
            <Type id="sp-rules-ss-extra" title="Each extra hour (₦)" placeholder="None" value={branch.ss_extra_kobo} onChange={put('ss_extra_kobo')} />
            <Type id="sp-rules-ss-caution" title="Caution deposit (₦, optional)" placeholder="None" value={branch.ss_caution_kobo} onChange={put('ss_caution_kobo')} />
          </div>)}
      </section>

      <section style={box}>
        <h3 style={h}>Bookings made ahead</h3>
        <div style={grid}>
          <Pick id="sp-rules-part" title="Part payment when booking" options={PART} value={branch.part_type} onChange={put('part_type')} />
          {branch.part_type === 'percent' && <Type id="sp-rules-part-pct" title="Part payment (%)" value={branch.part_pct} decimal={false} onChange={put('part_pct')} />}
          {branch.part_type === 'fixed' && <Type id="sp-rules-part-kobo" title="Part payment (₦)" value={branch.part_kobo} onChange={put('part_kobo')} />}
          <Pick id="sp-rules-cancel" title="Free cancellation until" options={CANCEL} value={branch.cancel_hours} onChange={put('cancel_hours')} />
          <Pick id="sp-rules-refund" title="If the guest cancels in time" options={REFUND} value={branch.refund_rule} onChange={put('refund_rule')} />
        </div>
      </section>

      <section style={box}>
        {(branch.kitchen || branch.bar) && (
          <YesNo title="Will someone in the kitchen or bar watch a screen for orders?" value={branch.kitchen_screen !== false} onChange={put('kitchen_screen')}
            yesText="Yes, send orders to a screen" noText="No" noFirst={false} />)}
        <div style={grid}>
          <Pick id="sp-rules-id" title="Do you record the guest’s ID?" options={GUEST_ID} value={branch.guest_id} onChange={put('guest_id')} />
          <Pick id="sp-rules-stayover" title="Clean rooms while the guest is still staying?" options={STAYOVER} value={branch.stayover_days || '0'} onChange={put('stayover_days')} />
        </div>
      </section>

      {others.length > 0 && <div style={{ marginBottom: 10 }}><Tick checked={copy} onChange={toggleCopy}>Use these answers for {otherNames} too</Tick></div>}
      {children}
    </div>
  )
}
