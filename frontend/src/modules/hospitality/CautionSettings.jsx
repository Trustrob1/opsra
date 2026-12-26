/** CAUTION-1: the owner's rules for the refundable damage deposit, per branch. Saves on its own. */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, disabled, errBox } from '../inventory/stockUi'
import { getCautionRules, getUnitTypes, hospError, saveCautionRules, toKobo, toNaira } from '../../services/hospitality.service'
import { choice } from './RefundParts'

const show = (k) => (k ? String(toNaira(k)) : '')
const clean = (v) => v.replace(/[^0-9.]/g, '')

export default function CautionSettings({ property }) {
  const [f, setF] = useState(null)
  const [types, setTypes] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let live = true
    setF(null); setErr(''); setSaved(false)
    Promise.all([getCautionRules(property.id), getUnitTypes(property.id)]).then(([r, t]) => {
      if (!live) return
      const list = (Array.isArray(t) ? t : t?.items || []).filter((x) => x.is_active !== false)
      setTypes(list)
      setF({ enabled: r.enabled, mode: r.mode, long_stays: r.long_stays, can_edit: r.can_edit, night: show(r.night_kobo), hours: show(r.hours_kobo),
        by_type: Object.fromEntries(list.map((x) => [x.id, { night: show(r.by_type?.[x.id]?.night_kobo), hours: show(r.by_type?.[x.id]?.hours_kobo) }])) })
    }).catch((e) => { if (live) setErr(hospError(e)) })
    return () => { live = false }
  }, [property.id])
  if (!f) return err ? <section style={card}><div style={errBox} role="alert">{err}</div></section> : null
  const off = !f.can_edit || busy
  const set = (patch) => { setSaved(false); setF({ ...f, ...patch }) }
  const setType = (id, k, v) => set({ by_type: { ...f.by_type, [id]: { ...f.by_type[id], [k]: clean(v) } } })
  const save = async () => {
    setBusy(true); setErr('')
    try {
      await saveCautionRules(property.id, { enabled: f.enabled, mode: f.mode, long_stays: f.long_stays, night_kobo: toKobo(f.night) || 0, hours_kobo: toKobo(f.hours) || 0,
        by_type: Object.fromEntries(Object.entries(f.by_type).map(([id, v]) => [id, { night_kobo: toKobo(v.night) || 0, hours_kobo: toKobo(v.hours) || 0 }])) })
      setSaved(true)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const tick = (checked, onChange, title, text) => (
    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: off ? 'default' : 'pointer' }}>
      <input type="checkbox" style={{ width: 20, height: 20, flex: 'none' }} disabled={off} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><b style={{ fontSize: 14, color: ds.dark }}>{title}</b><br /><span style={{ fontSize: 13, color: ds.gray }}>{text}</span></span>
    </label>)
  const amount = (label, value, onChange, id) => (
    <div><label style={lab} htmlFor={id}>{label}</label><input id={id} style={inp} inputMode="decimal" disabled={off} value={value} onChange={(e) => onChange(clean(e.target.value))} /></div>)
  return (
    <section style={{ ...card, display: 'grid', gap: 12 }} aria-label="Caution deposit">
      <h3 style={{ margin: 0, fontSize: 16, color: ds.dark }}>Caution deposit (damage cover)</h3>
      {err && <div style={errBox} role="alert">{err}</div>}
      {tick(f.enabled, (v) => set({ enabled: v }), 'Ask every guest for a caution deposit', 'Returned after the room is checked. It does not pay the bill and is not counted as sales. No check-in without it.')}
      {f.enabled && <>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[['flat', 'Same for every room'], ['by_type', 'Different by room type']].map(([k, text]) => <button key={k} type="button" disabled={off} aria-pressed={f.mode === k} style={choice(f.mode === k)} onClick={() => set({ mode: k })}>{text}</button>)}
        </div>
        {f.mode === 'flat' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
            {amount('Overnight (₦)', f.night, (v) => set({ night: v }), 'cd-n')}
            {amount('Short stay (₦)', f.hours, (v) => set({ hours: v }), 'cd-h')}
          </div>) : types.map((t) => (
          <div key={t.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, alignItems: 'end' }}>
            <b style={{ fontSize: 14, color: ds.dark, alignSelf: 'center' }}>{t.name}</b>
            {amount('Overnight (₦)', f.by_type[t.id]?.night || '', (v) => setType(t.id, 'night', v), `cd-n-${t.id}`)}
            {amount('Short stay (₦)', f.by_type[t.id]?.hours || '', (v) => setType(t.id, 'hours', v), `cd-h-${t.id}`)}
          </div>))}
        {tick(f.long_stays, (v) => set({ long_stays: v }), 'Long stays pay it too', 'Uses the overnight amount, once, at check-in.')}
        <p style={{ margin: 0, fontSize: 13, color: ds.gray }}>Guests already staying are not asked to pay.</p>
      </>}
      {f.can_edit ? <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save caution deposit'}</button>
        {saved && <span role="status" style={{ color: '#136B3A', fontWeight: 700 }}>Saved</span>}
      </div> : <p style={{ margin: 0, fontSize: 13, color: ds.gray }}>Only the owner can change this.</p>}
    </section>)
}
