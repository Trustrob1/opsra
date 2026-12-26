/** LONG-STAY-1: New booking › Long stay. Room, start date, guest and what is paid now, on one screen. */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, disabled, errBox, nairaShort } from '../inventory/stockUi'
import { getAvailability, getLongStayRules, createLongStay, getPaymentAccounts, hospError, isoToday, addDays, niceDay, toNaira, toKobo } from '../../services/hospitality.service'
import Loading from '../../components/Loading'
import IdTypeSelect from './IdTypeSelect'
import { coverage, PAYS } from './longStayLogic'

const money = (kobo) => nairaShort(toNaira(kobo))
const head = { fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: ds.gray, marginBottom: 10 }
const pill = (on) => ({ minHeight: 42, padding: '0 16px', borderRadius: 999, border: `1.5px solid ${on ? '#2467E3' : ds.border}`, background: on ? '#2467E3' : '#fff', color: on ? '#fff' : ds.dark, fontWeight: 700, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer' })
const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }
const METHODS = [['cash', 'Cash'], ['bank_transfer', 'Transfer'], ['pos', 'POS'], ['', 'Nothing yet']]

export default function LongStayForm({ property, canManage, prefill, onBooked }) {
  const phone = useIsMobile()
  const [start, setStart] = useState(prefill?.check_in || isoToday())
  const [av, setAv] = useState(null)
  const [rules, setRules] = useState(null)
  const [unitId, setUnitId] = useState(prefill?.unit?.id || '')
  const [guest, setGuest] = useState(() => ({ guest_name: prefill?.guest?.guest_name || '', guest_phone: prefill?.guest?.guest_phone || '', id_type: prefill?.guest?.id_type || '', id_number: prefill?.guest?.id_number || '', notes: '' }))
  const [pays, setPays] = useState('monthly')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState(null)
  const [account, setAccount] = useState('')
  const [accts, setAccts] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { getLongStayRules(property.id).then(setRules).catch(() => setRules(null)) }, [property.id])
  useEffect(() => { getPaymentAccounts(property.id, true).then(setAccts).catch(() => setAccts([])) }, [property.id])
  useEffect(() => {
    setAv(null); setErr('')
    const from = start < isoToday() ? isoToday() : start       // an earlier start: the room must be free from today on
    getAvailability(property.id, from, addDays(from, 90)).then(setAv).catch((e) => setErr(hospError(e)))
  }, [property.id, start])

  const rooms = (av?.types || []).flatMap((t) => t.units.map((u) => ({ ...u, type_id: t.unit_type_id, type_name: t.name, rate: t.avg_rate_kobo })))
  const room = rooms.find((x) => x.id === unitId)
  const rate = room?.rate || 0
  const kobo = method === '' ? 0 : toKobo(amount) || 0
  const cov = coverage(kobo, rate, Number(rules?.free_every) || 0, Number(rules?.free_nights) || 0)
  const earlier = start < isoToday()                          // already staying: the nights since then are charged now
  const nightsIn = earlier ? Math.round((new Date(`${isoToday()}T00:00:00`) - new Date(`${start}T00:00:00`)) / 86400000) + 1 : 0
  const owedNow = Math.max(0, nightsIn * rate - kobo)
  const kind = method === 'pos' ? 'pos' : method === 'bank_transfer' ? 'bank' : null
  const opts = kind ? accts.filter((a) => a.kind === kind) : []
  const acctId = opts.length === 1 ? opts[0].id : account
  const why = !room ? 'Choose a room.' : !guest.guest_name.trim() ? 'Enter the guest’s name.' : method === null ? 'Say how the guest is paying.'
    : method && kobo <= 0 ? 'Enter the amount paid now.' : opts.length && !acctId ? (kind === 'pos' ? 'Choose the POS terminal.' : 'Choose the bank account.') : ''

  const submit = async () => {
    if (why || busy) return
    setBusy(true); setErr('')
    try {
      const made = await createLongStay({
        property_id: property.id, unit_type_id: room.type_id, unit_id: room.id, check_in: start, pays,
        guest_name: guest.guest_name.trim(), guest_phone: guest.guest_phone.trim() || null, notes: guest.notes.trim() || null,
        id_type: guest.id_type || null, id_number: guest.id_number.trim() || null,
        amount_kobo: kobo, method: method || null, payment_account_id: acctId || null,
      })
      onBooked(made, made.note || '')
    } catch (e) {
      setErr(!e?.response ? 'No connection to Opsra. The booking may not have been saved. Check Front desk before you try again.' : hospError(e, 'Could not save the long stay.'))
    } finally { setBusy(false) }
  }

  const row = (a, b) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span style={{ color: ds.gray }}>{a}</span><b style={{ color: ds.dark, textAlign: 'right' }}>{b}</b></div>
  return (
    <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 350px', gap: 20, alignItems: 'start' }}>
      <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
        <section style={card} aria-label="Room">
          <div style={head}>1 · Start date and room</div>
          <div style={{ maxWidth: 200, marginBottom: 12 }}><label style={lab} htmlFor="ls-d">Starts</label><input id="ls-d" type="date" style={inp} min={canManage ? addDays(isoToday(), -365) : isoToday()} value={start} onChange={(e) => { if (e.target.value) { setStart(e.target.value); setUnitId('') } }} /></div>
          {canManage && !earlier && <p style={{ margin: '0 0 12px', color: ds.gray, fontSize: 13 }}>Guest already staying? Pick the date their unpaid nights began.</p>}
          {earlier && <p role="status" style={{ margin: '0 0 12px', color: '#7A5300', fontSize: 13.5, fontWeight: 600 }}>Already staying: every night from {niceDay(start)} to tonight is charged. Enter only money paid for those nights.</p>}
          {!av && !err && <Loading list />}
          {av && !rooms.length && <p style={{ margin: 0, fontWeight: 600, color: ds.dark }}>No room is free from that date.</p>}
          {rooms.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${phone ? 130 : 160}px, 1fr))`, gap: 8, maxHeight: 290, overflowY: 'auto', padding: 2 }}>
              {rooms.map((x) => { const on = x.id === unitId; return (
                <button key={x.id} type="button" aria-pressed={on} onClick={() => setUnitId(x.id)} style={{ display: 'grid', gap: 2, textAlign: 'left', border: `2px solid ${on ? '#2467E3' : ds.border}`, background: on ? '#E4EDFD' : '#fff', borderRadius: 12, padding: '8px 10px', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0 }}>
                  <b style={{ fontSize: 15.5, color: ds.dark }}>Room {x.number}</b>
                  <span style={{ fontSize: 12.5, color: ds.gray, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{x.type_name}</span>
                  <b style={{ fontSize: 14, color: ds.dark }}>{money(x.rate)} a night</b>
                </button>) })}
            </div>)}
        </section>

        <section style={card} aria-label="Guest">
          <div style={head}>2 · Guest</div>
          <div style={two}>
            <div><label style={lab} htmlFor="ls-n">Name</label><input id="ls-n" style={inp} maxLength={120} value={guest.guest_name} onChange={(e) => setGuest({ ...guest, guest_name: e.target.value })} /></div>
            <div><label style={lab} htmlFor="ls-p">Phone</label><input id="ls-p" style={inp} maxLength={40} inputMode="tel" value={guest.guest_phone} onChange={(e) => setGuest({ ...guest, guest_phone: e.target.value })} /></div>
            <div><label style={lab} htmlFor="ls-it">ID type</label><IdTypeSelect id="ls-it" style={inp} value={guest.id_type} onChange={(v) => setGuest({ ...guest, id_type: v })} /></div>
            <div><label style={lab} htmlFor="ls-in">ID number</label><input id="ls-in" style={inp} maxLength={60} value={guest.id_number} onChange={(e) => setGuest({ ...guest, id_number: e.target.value })} /></div>
          </div>
          <div style={{ marginTop: 12 }}><label style={lab} htmlFor="ls-nt">Note (optional)</label><input id="ls-nt" style={inp} maxLength={500} value={guest.notes} onChange={(e) => setGuest({ ...guest, notes: e.target.value })} /></div>
        </section>

        <section style={card} aria-label="Payment">
          <div style={head}>3 · Payment</div>
          <div style={lab}>The guest usually pays</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>{PAYS.map(([k, label]) => <button key={k} type="button" aria-pressed={pays === k} style={pill(pays === k)} onClick={() => setPays(k)}>{label}</button>)}</div>
          <div style={lab}>Paying now by</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>{METHODS.map(([k, label]) => <button key={label} type="button" aria-pressed={method === k} style={pill(method === k)} onClick={() => { setMethod(k); setAccount('') }}>{label}</button>)}</div>
          {method ? <div style={two}>
            <div><label style={lab} htmlFor="ls-am">Amount (₦)</label><input id="ls-am" style={{ ...inp, fontSize: 18, fontWeight: 700 }} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} /></div>
            {opts.length > 1 && <div><label style={lab} htmlFor="ls-a">{kind === 'pos' ? 'POS terminal' : 'Bank account'}</label>
              <select id="ls-a" style={inp} value={account} onChange={(e) => setAccount(e.target.value)}><option value="">Choose</option>{opts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
          </div> : null}
        </section>
      </div>

      <aside style={{ ...card, display: 'grid', gap: 10, position: phone ? 'static' : 'sticky', top: 16 }} aria-label="Summary">
        <h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>Long stay</h2>
        {row('Room', room ? `${room.number} · ${room.type_name}` : 'Not chosen')}
        {row('Starts', niceDay(start))}
        {row('Ends', 'No end date')}
        {row('Regular rate', rate ? `${money(rate)} a night` : '—')}
        {Number(rules?.free_nights) > 0 && row('Free nights', `${rules.free_nights} for every ${rules.free_every} paid`)}
        {earlier && rate > 0 && row(`${nightsIn} night${nightsIn === 1 ? '' : 's'} to tonight`, owedNow ? `${money(owedNow)} owed` : 'Paid')}
        {cov.nights > 0 && (
          <div style={{ background: ds.mint, borderRadius: 12, padding: '10px 14px' }} aria-live="polite">
            <div style={{ fontWeight: 700, color: ds.dark }}>{money(kobo)} covers {cov.paid} night{cov.paid === 1 ? '' : 's'}{cov.free ? ` + ${cov.free} free` : ''}</div>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>Paid up to {niceDay(addDays(start, cov.nights))}</div>
          </div>)}
        {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
        {why && <div style={{ color: ds.gray, fontSize: 13.5 }}>{why}</div>}
        <button type="button" style={{ ...disabled(btnP, !!why || busy), minHeight: 50, justifyContent: 'center' }} disabled={!!why || busy} onClick={submit}>
          {busy ? 'Saving…' : canManage ? 'Start long stay' : 'Send to manager for approval'}</button>
        {!canManage && <div style={{ color: ds.gray, fontSize: 13 }}>The room is kept for the guest while you wait.</div>}
      </aside>
    </div>
  )
}
