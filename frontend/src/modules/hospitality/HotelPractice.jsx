/**
 * frontend/src/modules/hospitality/HotelPractice.jsx
 * HOTEL-CHECKS-1: a practice booking and order with the hotel's own prices. Nothing is created; only "it was done" is saved.
 */
import { useEffect, useState } from 'react'
import { CalendarDays, Check, ChevronLeft, ReceiptText, Wrench } from 'lucide-react'
import { ds } from '../../utils/ds'
import { Tile } from '../hotelsignup/IconTile'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import { getPracticeData, getPracticeQuote, savePractice, hospError, toNaira } from '../../services/hospitality.service'

const money = (k) => nairaShort(toNaira(k))
const OUTLET = { restaurant: 'Kitchen', bar: 'Bar', room_service: 'Room service' }

function Row({ label, value, bold }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: `1px solid ${ds.border}`, fontSize: 15, fontWeight: bold ? 800 : 400, color: ds.dark }}>
      <span style={{ minWidth: 0 }}>{label}</span><span style={{ textAlign: 'right' }}>{value}</span>
    </div>)
}

export default function HotelPractice({ phone, onBack, onFix }) {
  const [branch, setBranch] = useState('')
  const [data, setData] = useState(null)
  const [f, setF] = useState({ type: '', arrive: '', leave: '' })
  const [q, setQ] = useState(null)
  const [order, setOrder] = useState({})          // menu item id -> how many
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    setData(null); setOrder({}); setQ(null)
    getPracticeData(branch || undefined).then((d) => {
      if (!live) return
      setData(d); setErr('')
      setF({ type: d.types[0]?.id || '', arrive: d.arrive, leave: d.leave })
    }).catch((e) => live && setErr(hospError(e)))
    return () => { live = false }
  }, [branch])

  useEffect(() => {
    let live = true
    setQ(null)
    if (data && f.type && f.arrive && f.leave && f.leave > f.arrive) {
      getPracticeQuote({ property_id: data.property_id, unit_type_id: f.type, check_in: f.arrive, check_out: f.leave })
        .then((x) => { if (live) { setQ(x); setErr('') } }).catch((e) => live && setErr(hospError(e)))
    }
    return () => { live = false }
  }, [data, f.type, f.arrive, f.leave])

  const lines = data ? data.menu.filter((m) => order[m.id]) : []
  const total = lines.reduce((s, m) => s + m.price_kobo * order[m.id], 0)
  const done = [q && 'booking', lines.length > 0 && 'order'].filter(Boolean)
  const yes = async () => {
    setBusy(true); setErr('')
    try { await savePractice(done); onBack() } catch (e) { setErr(hospError(e)); setBusy(false) }
  }
  const change = (id, by) => setOrder((o) => ({ ...o, [id]: Math.max(0, Math.min(99, (o[id] || 0) + by)) }))
  const h = { margin: '0 0 8px', fontSize: 17, color: ds.dark }
  const small = { ...btnG, minHeight: 36, minWidth: 36, padding: 0, justifyContent: 'center' }
  const big = { minHeight: phone ? 52 : 44 }
  const same = f.arrive && f.leave && f.leave <= f.arrive

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div><button type="button" style={{ ...btnG, minHeight: 40 }} onClick={onBack}><ChevronLeft size={16} aria-hidden="true" />Check your hotel</button></div>
      <div>
        <h2 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Practice</h2>
        <div style={{ color: ds.gray, fontSize: 14, marginTop: 4 }}>See what your staff and guests will see, using your own prices.</div>
      </div>
      <div style={{ background: '#2A2F3A', color: '#fff', borderRadius: 12, padding: '12px 14px', fontSize: 14 }}><b>PRACTICE.</b> Nothing here is saved or counted.</div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {!data ? !err && <div style={card}>Loading…</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
          <div style={card}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}><Tile icon={CalendarDays} /><h3 style={{ ...h, margin: 0 }}>Practice booking</h3></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10, marginBottom: 8 }}>
              <div><label style={lab} htmlFor="pr-branch">Branch</label>
                <select id="pr-branch" style={inp} value={data.property_id} onChange={(e) => setBranch(e.target.value)}>
                  {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
              <div><label style={lab} htmlFor="pr-type">Room type</label>
                <select id="pr-type" style={inp} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                  {data.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
              <div><label style={lab} htmlFor="pr-in">Arrives</label><input id="pr-in" type="date" style={inp} value={f.arrive} onChange={(e) => setF({ ...f, arrive: e.target.value })} /></div>
              <div><label style={lab} htmlFor="pr-out">Leaves</label><input id="pr-out" type="date" style={inp} value={f.leave} onChange={(e) => setF({ ...f, leave: e.target.value })} /></div>
            </div>
            {same && <div style={{ color: '#9B1C1C', fontSize: 14 }}>The leaving date must be after the arrival date.</div>}
            {data.types.length === 0 && <div style={{ color: ds.gray }}>This branch has no room types yet.</div>}
            {q && (
              <div>
                <Row label={new Set(q.rates_kobo).size === 1 ? `${q.nights} night${q.nights === 1 ? '' : 's'} × ${money(q.rates_kobo[0])}` : `${q.nights} nights`} value={money(q.total_kobo)} />
                <Row label="Total" value={money(q.total_kobo)} bold />
                {q.to_book_kobo > 0 && <Row label="To pay to book" value={money(q.to_book_kobo)} />}
                {q.caution_kobo > 0 && <Row label="Caution deposit" value={money(q.caution_kobo)} />}
                <Row label="Check-in / check-out" value={`${q.check_in_time} / ${q.check_out_time}`} />
                <Row label="Guest pays into" value={q.bank || 'No bank account yet'} />
              </div>)}
          </div>
          <div style={card}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}><Tile icon={ReceiptText} /><h3 style={{ ...h, margin: 0 }}>Practice order</h3></div>
            {data.menu.length === 0 ? <div style={{ color: ds.gray }}>This branch has no menu.</div> : (
              <>
                {lines.map((m) => (
                  <div key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: `1px solid ${ds.border}`, fontSize: 15 }}>
                    <span style={{ flex: 1, minWidth: 0, color: ds.dark }}>{m.name} <span style={{ color: ds.gray, fontSize: 13 }}>· {OUTLET[m.outlet] || m.outlet}</span></span>
                    <button type="button" style={small} aria-label={`One less ${m.name}`} onClick={() => change(m.id, -1)}>−</button>
                    <b style={{ minWidth: 20, textAlign: 'center' }}>{order[m.id]}</b>
                    <button type="button" style={small} aria-label={`One more ${m.name}`} onClick={() => change(m.id, 1)}>+</button>
                    <span style={{ minWidth: 70, textAlign: 'right' }}>{money(m.price_kobo * order[m.id])}</span>
                  </div>))}
                {lines.length > 0 && <Row label="Total" value={money(total)} bold />}
                <div style={{ marginTop: 10 }}><label style={lab} htmlFor="pr-add">Add from menu</label>
                  <select id="pr-add" style={inp} value="" onChange={(e) => e.target.value && change(e.target.value, 1)}>
                    <option value="">Choose a dish or drink…</option>
                    {data.menu.map((m) => <option key={m.id} value={m.id}>{m.name} · {money(m.price_kobo)}</option>)}</select></div>
              </>)}
          </div>
        </div>)}
      {data && (
        <div>
          <div style={{ fontWeight: 700, marginBottom: 8, color: ds.dark }}>Does this look right?</div>
          {done.length === 1 && done[0] === 'booking' && data.menu.length > 0 && <div style={{ color: ds.gray, fontSize: 14, marginBottom: 8 }}>Add something from the menu to practise an order too.</div>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" style={disabled({ ...btnP, ...big }, busy || !done.length)} disabled={busy || !done.length} onClick={yes}><Check size={16} aria-hidden="true" />Yes, looks right</button>
            <button type="button" style={{ ...btnG, ...big }} onClick={onFix}><Wrench size={15} aria-hidden="true" />No, fix my setup</button>
          </div>
        </div>)}
    </div>
  )
}
