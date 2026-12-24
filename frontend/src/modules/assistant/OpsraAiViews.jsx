/**
 * frontend/src/modules/assistant/OpsraAiViews.jsx
 * OPSRA-AI-1: today's money card, who recorded what, and the check against a staff member's book.
 * All amounts from the server are in kobo.
 */
import { useEffect, useState } from 'react'
import { getSalesCheck, saveSalesCheck } from '../../services/assistant.service'

const C = { ink: '#1B1F28', gray: '#5B6270', line: '#E1E5EC', blue: '#2467E3', red: '#B03A2E' }
const card = { background: '#FFFFFF', border: `1px solid ${C.line}`, borderRadius: 16, padding: 14 }
const primary = { width: '100%', minHeight: 48, border: 0, borderRadius: 14, background: C.blue, color: '#FFFFFF', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }
const row = { display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, padding: '6px 0' }
const METHOD = { cash: 'Cash', bank_transfer: 'Transfer', ussd: 'USSD', pos: 'POS', paystack: 'Online', other: 'Other' }
const COLUMNS = [['cash', 'Cash'], ['transfer', 'Transfer'], ['pos', 'POS']]

export const naira = (kobo) => `₦${((Number(kobo) || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const detail = (e, fallback) => (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : fallback)
const lagosToday = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10)

function Problem({ text, retry }) {
  return (
    <div role="alert" style={{ ...card, fontSize: 14 }}>
      {text} {retry && <button type="button" onClick={retry} style={{ border: 0, background: 'none', color: C.blue, fontWeight: 700, cursor: 'pointer', minHeight: 32 }}>Try again</button>}
    </div>
  )
}

export function MoneyCard({ today, error, retry, onCheck, onAsk }) {
  if (error) return <Problem text="Today's money could not be loaded." retry={retry} />
  if (!today) return <div style={{ color: C.gray, fontSize: 14 }}>Loading…</div>
  const m = today.money
  if (!m) return <Problem text="Today's money could not be read just now." retry={retry} />
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={card}>
        <div style={{ fontSize: 12, color: C.gray }}>Money received today, up to {today.time}</div>
        <div style={{ fontSize: 32, fontWeight: 800 }}>{naira(m.total)}</div>
        <div style={{ fontSize: 13, color: C.gray }}>Yesterday, whole day: {naira(m.yesterday)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 12 }}>
          {[...COLUMNS, ...(m.other ? [['other', 'Online / other']] : [])].map(([k, label]) => (
            <div key={k} style={{ background: '#F6F7FA', borderRadius: 10, padding: '8px 10px' }}>
              <div style={{ fontSize: 12, color: C.gray }}>{label}</div>
              <div style={{ fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' }}>{naira(m[k])}</div>
            </div>
          ))}
        </div>
      </div>
      <div style={card}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Sales made today</div>
        {today.sales === null && <div style={{ fontSize: 13, color: C.gray }}>Could not be read just now.</div>}
        {today.sales?.length === 0 && <div style={{ fontSize: 13, color: C.gray }}>No sales recorded yet.</div>}
        {today.sales?.map((s) => <div key={s.label} style={row}><span>{s.label}</span><b>{naira(s.amount_kobo)}</b></div>)}
        <div style={{ fontSize: 12, color: C.gray, marginTop: 6 }}>Sales can differ from money received, for example when a guest has not paid yet.</div>
      </div>
      <button type="button" onClick={onCheck} style={primary}>Check against staff books</button>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {['Who has not paid?', 'Compare this week with last week'].map((q) => (
          <button key={q} type="button" onClick={() => onAsk(q)} style={{ minHeight: 40, padding: '0 14px', borderRadius: 999, border: '1px solid #C9D0DC', background: '#FFFFFF', color: C.ink, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>{q}</button>
        ))}
      </div>
    </div>
  )
}

export function StaffList({ branch, day, setDay, onPick }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    setData(null); setError('')
    getSalesCheck(day, branch?.id).then((d) => live && setData(d)).catch((e) => live && setError(detail(e, 'The records could not be loaded.')))
    return () => { live = false }
  }, [day, branch?.id, n])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 700 }}>
        Day
        <input type="date" value={day || lagosToday()} max={lagosToday()} onChange={(e) => setDay(e.target.value)} style={{ height: 40, border: '1px solid #C9D0DC', borderRadius: 10, padding: '0 10px', fontFamily: 'inherit', fontSize: 14 }} />
      </label>
      {error && <Problem text={error} retry={() => setN((x) => x + 1)} />}
      {!data && !error && <div style={{ color: C.gray, fontSize: 14 }}>Loading…</div>}
      {data && data.staff.length === 0 && <div style={{ ...card, fontSize: 14 }}>No payments were recorded on this day.</div>}
      {data && data.staff.length > 0 && <div style={{ fontSize: 14 }}>Opsra recorded <b>{naira(data.total)}</b>. Choose a staff member and enter what their book shows.</div>}
      {data?.staff.map((s) => (
        <div key={s.staff_id || 'none'} style={card}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontWeight: 700 }}><span>{s.name}</span><span style={{ fontSize: 18 }}>{naira(s.recorded.total)}</span></div>
          <div style={{ fontSize: 12, color: C.gray, paddingBottom: 6, borderBottom: `1px solid ${C.line}` }}>{s.count} {s.count === 1 ? 'payment' : 'payments'}</div>
          {[...COLUMNS, ...(s.recorded.other ? [['other', 'Online / other']] : [])].map(([k, label]) => <div key={k} style={{ ...row, padding: '3px 0' }}><span>{label}</span><b>{naira(s.recorded[k])}</b></div>)}
          {s.last_check && (
            <div style={{ fontSize: 12.5, color: s.last_check.difference_kobo ? C.red : '#1F7A4D', fontWeight: 700, margin: '6px 0' }}>
              Last checked by {s.last_check.by}: {s.last_check.difference_kobo ? `book was ${naira(Math.abs(s.last_check.difference_kobo))} ${s.last_check.difference_kobo < 0 ? 'less' : 'more'}` : 'it matched'}
            </div>
          )}
          <button type="button" onClick={() => onPick(s, data.day)} style={{ ...primary, marginTop: 8 }}>Check against their book</button>
        </div>
      ))}
    </div>
  )
}

export function BookCheck({ person, branch, wide, onSaved }) {
  const [book, setBook] = useState({ cash: '', transfer: '', pos: '' })
  const [ticked, setTicked] = useState([])
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const typed = COLUMNS.map(([k, label]) => {
    const text = String(book[k]).replace(/[,₦\s]/g, '')
    if (!text) return null
    const n = Number(text)
    return { k, label, bad: !Number.isFinite(n) || n < 0, diff: Math.round(n * 100) - person.recorded[k] }
  }).filter(Boolean)
  const bad = typed.some((x) => x.bad)
  const off = bad ? [] : typed.filter((x) => x.diff)
  const total = off.reduce((a, x) => a + x.diff, 0)
  const missing = total < 0 && ticked.length ? person.payments.find((p) => !ticked.includes(p.id) && p.amount_kobo === -total) : null

  const save = async () => {
    setSaving(true); setError('')
    try {
      await saveSalesCheck({ staff_id: person.staff_id, day: person.day, branch_id: branch?.id || null, book, ticked, note })
      onSaved()
    } catch (e) {
      setError(detail(e, 'The check was not saved. Please try again.'))
      setSaving(false)
    }
  }

  const grid = { display: 'grid', gridTemplateColumns: '72px minmax(0, 1fr) minmax(0, 1fr)', gap: 8, alignItems: 'center' }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 17, fontWeight: 800 }}>Check: {person.name} <span style={{ fontSize: 13, fontWeight: 500, color: C.gray }}>{person.day}{branch ? ` · ${branch.name}` : ''}</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: wide ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: 10, alignItems: 'start' }}>
        <div style={card}>
          <div style={{ ...grid, fontSize: 12, color: C.gray }}><span /><span style={{ textAlign: 'right' }}>Opsra recorded</span><span style={{ textAlign: 'right' }}>Their book</span></div>
          {COLUMNS.map(([k, label]) => (
            <div key={k} style={{ ...grid, padding: '4px 0' }}>
              <label htmlFor={`book-${k}`} style={{ fontSize: 14, fontWeight: 600 }}>{label}</label>
              <div style={{ fontSize: 14, textAlign: 'right' }}>{naira(person.recorded[k])}</div>
              <input id={`book-${k}`} inputMode="decimal" value={book[k]} onChange={(e) => setBook({ ...book, [k]: e.target.value })}
                style={{ minWidth: 0, width: '100%', boxSizing: 'border-box', height: 44, border: `1px solid ${off.some((x) => x.k === k) ? C.red : '#C9D0DC'}`, borderRadius: 10, padding: '0 10px', textAlign: 'right', fontSize: 16, fontFamily: 'inherit' }} />
            </div>
          ))}
          {bad && <div role="alert" style={{ color: C.red, fontSize: 13 }}>Enter amounts in figures only.</div>}
          {!bad && typed.length > 0 && (
            <div role="status" style={{ marginTop: 8, background: off.length ? '#FDECEA' : '#E6F4EC', color: off.length ? '#8E2A20' : '#1F7A4D', borderRadius: 10, padding: 10, fontSize: 14, fontWeight: 700 }}>
              {off.length ? off.map((x) => <div key={x.k}>{x.label}: book is {naira(Math.abs(x.diff))} {x.diff < 0 ? 'less' : 'more'} than Opsra</div>) : `${typed.map((x) => x.label).join(', ')} matched`}
            </div>
          )}
          <label htmlFor="book-note" style={{ display: 'block', fontSize: 13, fontWeight: 700, margin: '12px 0 4px' }}>Note</label>
          <input id="book-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="What did they say?" style={{ width: '100%', boxSizing: 'border-box', height: 44, border: '1px solid #C9D0DC', borderRadius: 10, padding: '0 10px', fontSize: 16, fontFamily: 'inherit' }} />
          {error && <div role="alert" style={{ color: C.red, fontSize: 13, marginTop: 8 }}>{error}</div>}
          <button type="button" onClick={save} disabled={saving || bad || !typed.length} style={{ ...primary, marginTop: 12, opacity: saving || bad || !typed.length ? 0.5 : 1 }}>{saving ? 'Saving…' : 'Save this check'}</button>
        </div>
        <div style={{ ...card, padding: '10px 8px' }}>
          <div style={{ fontSize: 13, fontWeight: 700, padding: '0 6px 4px' }}>Payments · tick the receipts you hold on paper</div>
          {person.payments.map((p) => (
            <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 48, borderBottom: '1px solid #F1F3F8', fontSize: 14, padding: '0 6px', background: missing?.id === p.id ? '#FDECEA' : 'transparent' }}>
              <input type="checkbox" checked={ticked.includes(p.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, p.id] : ticked.filter((i) => i !== p.id))} style={{ width: 20, height: 20, flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0 }}><b>{p.number || 'No number'}</b> · {p.what}<span style={{ display: 'block', fontSize: 12, color: C.gray }}>{METHOD[p.method] || p.method} · {p.time}</span></span>
              <b>{naira(p.amount_kobo)}</b>
            </label>
          ))}
          {missing && <div style={{ fontSize: 13, padding: '8px 6px 0' }}>{missing.number} ({naira(missing.amount_kobo)}) is not ticked. It matches the difference.</div>}
        </div>
      </div>
    </div>
  )
}
