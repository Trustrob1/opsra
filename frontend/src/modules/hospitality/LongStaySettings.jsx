/** LONG-STAY-1: the branch's rules for stays with no end date. Only the owner changes them. */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, disabled, errBox } from '../inventory/stockUi'
import { getLongStayRules, saveLongStayRules, hospError } from '../../services/hospitality.service'
import Loading from '../../components/Loading'
import { LEAVE_RULES } from './longStayLogic'

const num = { ...inp, width: 90, textAlign: 'center', fontSize: 17, fontWeight: 700 }
const line = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 15.5, color: ds.dark }

export default function LongStaySettings({ property }) {
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setF(null); setErr('')
    getLongStayRules(property.id).then(setF).catch((e) => setErr(hospError(e)))
  }, [property.id])
  if (!f) return <section style={card} aria-label="Long stays">{err ? <div style={errBox} role="alert">{err}</div> : <Loading />}</section>
  const off = !f.can_edit
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setMsg('') }
  const digits = (v) => v.replace(/[^0-9]/g, '')
  const save = async () => {
    setBusy(true); setErr(''); setMsg('')
    try {
      await saveLongStayRules(property.id, { free_every: Number(f.free_every) || 30, free_nights: Number(f.free_nights) || 0, leave_rule: f.leave_rule, warn_days: Number(f.warn_days) || 0 })
      setMsg('Saved. Stays already running keep the free nights they started with.')
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  return (
    <section style={{ ...card, display: 'grid', gap: 14 }} aria-label="Long stays">
      <div>
        <h3 style={{ margin: '0 0 6px', fontSize: 16, color: ds.dark }}>Long stays (no end date)</h3>
        <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>The guest is charged one night at a time at the regular rate and pays whenever they like. A manager approves each one.</p>
      </div>
      <div style={line}>
        <span>For every</span>
        <input aria-label="Nights paid" inputMode="numeric" disabled={off} style={num} value={f.free_every} onChange={(e) => set('free_every', digits(e.target.value))} />
        <span>nights paid, give</span>
        <input aria-label="Free nights" inputMode="numeric" disabled={off} style={num} value={f.free_nights} onChange={(e) => set('free_nights', digits(e.target.value))} />
        <span>free nights</span>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 8 }}>
        <legend style={{ ...lab, padding: 0 }}>When a long stay guest leaves before the money is used up</legend>
        {LEAVE_RULES.map(([k, title, sub]) => (
          <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1.5px solid ${f.leave_rule === k ? ds.teal : ds.border}`, background: f.leave_rule === k ? ds.mint : '#fff', borderRadius: 12, padding: '10px 14px' }}>
            <input type="radio" name="ls-rule" disabled={off} checked={f.leave_rule === k} onChange={() => set('leave_rule', k)} style={{ marginTop: 3 }} />
            <span><b style={{ color: ds.dark, fontSize: 14.5 }}>{title}</b><span style={{ display: 'block', color: ds.gray, fontSize: 13 }}>{sub}</span></span>
          </label>))}
      </fieldset>
      <div style={line}>
        <span>Remind us</span>
        <input aria-label="Days before the money runs out" inputMode="numeric" disabled={off} style={num} value={f.warn_days} onChange={(e) => set('warn_days', digits(e.target.value))} />
        <span>days before the money runs out</span>
      </div>
      {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      {off ? <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>Only the owner can change these.</p>
        : <div><button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save long stay rules'}</button></div>}
    </section>
  )
}
