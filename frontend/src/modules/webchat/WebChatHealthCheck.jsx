/**
 * frontend/src/modules/webchat/WebChatHealthCheck.jsx — ASSESS-2
 * The Health Check tab: every Business Health Check taken on this business's website (e.g. trustrobert.com/assessment),
 * newest first, with score, priority and where the follow-up emails are. Click one to see every answer and the fixes
 * that were emailed. Read-only. Owner, operations manager and admin only (the server checks again).
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { getAssessments, getAssessment } from '../../services/webchat.service'
import { ds } from '../../utils/ds'
import { ago } from './chatsView'

const card = { background: '#fff', border: `1px solid ${ds.border}`, borderRadius: ds.radius.lg, boxShadow: ds.cardShadow }
const input = { boxSizing: 'border-box', minHeight: 40, padding: '8px 10px', border: `1px solid ${ds.border}`, borderRadius: ds.radius.sm, fontSize: 14, fontFamily: ds.fontDm }
const TONES = { hot: ['#FDECEC', '#9F1C1C'], warm: ['#FFF6E0', '#8A5A00'], nurture: ['#F1F3F5', '#5B6570'], good: ['#E6F6EC', '#13663A'], info: ['#E8F1FB', '#1D4F91'] }
const PRIORITY = { hot: 'Hot', warm: 'Warm', nurture: 'Nurture' }
const FILTERS = [['all', 'All'], ['hot', 'Hot'], ['warm', 'Warm'], ['nurture', 'Nurture']]
const TYPES = { retail: 'Retail', service: 'Service', realestate: 'Real estate', other: 'Other' }
const TIMING = { this_month: 'This month', three_months: 'Within 3 months', exploring: 'Just exploring' }
const TEAM = { solo: 'Just them', '2-5': '2–5 staff', '6-20': '6–20 staff', '21-50': '21–50 staff', '50+': '50+ staff' }
const PAGE = 50

function Tag({ tone, children }) {
  const [bg, fg] = TONES[tone] || TONES.nurture
  return <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: bg, color: fg, whiteSpace: 'nowrap' }}>{children}</span>
}

function Row({ label, children }) {
  return (
    <div style={{ display: 'flex', gap: 8, fontSize: 13, padding: '3px 0' }}>
      <span style={{ color: ds.gray, minWidth: 110 }}>{label}</span><span style={{ color: ds.dark, wordBreak: 'break-word' }}>{children}</span>
    </div>
  )
}

function Detail({ id, onClose, onOpenLead }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    getAssessment(id).then((x) => live && setD(x)).catch(() => live && setErr('This result did not load.'))
    return () => { live = false }
  }, [id])
  const ANS = { Yes: 'good', Sometimes: 'warm', No: 'hot' }
  return (
    <aside aria-label="Health Check result" style={{ ...card, flex: '1 1 360px', minWidth: 300, padding: 16, alignSelf: 'flex-start', maxHeight: '78vh', overflow: 'auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, color: ds.dark, fontFamily: ds.fontDm }}>{d ? `${d.first_name}${d.business_name ? ` · ${d.business_name}` : ''}` : 'Loading…'}</div>
          {d && <div style={{ fontSize: 12, color: ds.gray }}>Took the check {ago(d.created_at)}</div>}
        </div>
        <button type="button" aria-label="Close result" onClick={onClose} style={{ border: 0, background: 'none', fontSize: 20, cursor: 'pointer', color: ds.gray, minWidth: 40, minHeight: 40 }}>×</button>
      </div>
      {err && <p style={{ color: '#B42318', fontSize: 13 }}>{err}</p>}
      {d && (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, margin: '12px 0 4px' }}>
            <span style={{ fontSize: 30, fontWeight: 700, color: ds.dark, fontFamily: ds.fontDm }}>{d.score}</span>
            <span style={{ fontSize: 13, color: ds.gray }}>/100 · {d.band_name}</span>
            <Tag tone={d.priority}>{PRIORITY[d.priority] || d.priority}</Tag>
          </div>
          <div style={{ fontSize: 13, color: ds.dark, marginBottom: 10 }}>
            {['S', 'T', 'P'].filter((k) => d.pillars?.[k] != null).map((k) => `${d.pillar_names[k]} ${d.pillars[k]}`).join(' · ')}
          </div>
          <Row label="Email">{d.email}</Row>
          {d.whatsapp && <Row label="WhatsApp"><a href={`https://wa.me/${d.whatsapp}`} target="_blank" rel="noopener noreferrer" style={{ color: ds.teal }}>+{d.whatsapp}</a></Row>}
          <Row label="Business type">{TYPES[d.business_type] || d.business_type}</Row>
          <Row label="Team">{TEAM[d.team_size] || 'Not said'}</Row>
          <Row label="Wants to fix it">{TIMING[d.timing] || 'Not said'}</Row>
          <Row label="Report email">{d.emailed ? 'Sent' : 'Not sent'}</Row>
          <Row label="Follow-ups">{d.status}</Row>
          {d.lead_id && onOpenLead && (
            <button type="button" onClick={() => onOpenLead(d.lead_id)}
              style={{ margin: '10px 0 4px', minHeight: 40, padding: '8px 16px', borderRadius: ds.radius.sm, border: `1px solid ${ds.teal}`, background: '#fff', color: ds.teal, fontWeight: 600, cursor: 'pointer' }}>
              Open lead
            </button>
          )}
          {d.fixes?.length > 0 && (
            <>
              <h3 style={{ fontSize: 14, margin: '16px 0 8px', color: ds.dark }}>Top fixes sent to them</h3>
              {d.fixes.map((f, i) => (
                <div key={f.id} style={{ fontSize: 13, color: ds.dark, padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
                  <strong>{i + 1}. {f.name}</strong> <span style={{ color: ds.gray }}>(answered {f.answer})</span>
                  <div style={{ color: ds.gray, marginTop: 2 }}>{f.cost}</div>
                </div>
              ))}
            </>
          )}
          <h3 style={{ fontSize: 14, margin: '16px 0 8px', color: ds.dark }}>All answers</h3>
          {d.answers_list.map((a) => (
            <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, padding: '5px 0', borderTop: `1px solid ${ds.border}` }}>
              <span style={{ color: ds.dark }}>{a.leak} <span style={{ color: ds.gray }}>· {a.pillar}</span></span>
              <Tag tone={ANS[a.answer] || 'nurture'}>{a.answer}</Tag>
            </div>
          ))}
        </>
      )}
    </aside>
  )
}

export default function WebChatHealthCheck({ onOpenLead }) {
  const [days, setDays] = useState(90)
  const [flt, setFlt] = useState('all')
  const [data, setData] = useState(null)
  const [rows, setRows] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)

  const load = useCallback(async (offset) => {
    setBusy(true); setErr('')
    try {
      const d = await getAssessments({ days, priority: flt === 'all' ? undefined : flt, limit: PAGE, offset })
      setData(d)
      setRows((prev) => (offset ? [...prev, ...d.results] : d.results))
    } catch (e) {
      setErr(e?.response?.status === 403 && typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : 'The results did not load. Try again.')
    } finally { setBusy(false) }
  }, [days, flt])

  useEffect(() => { load(0) }, [load])

  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <div style={{ flex: '2 1 480px', minWidth: 300 }}>
        {data && data.counts.all > 0 && (
          <p style={{ fontSize: 13, color: ds.gray, margin: '0 0 10px' }}>
            {data.counts.all} {data.counts.all === 1 ? 'person' : 'people'} took the check · average score {data.average_score}/100
          </p>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={flt === k} onClick={() => setFlt(k)}
              style={{ minHeight: 36, padding: '6px 12px', borderRadius: 999, border: `1px solid ${flt === k ? ds.teal : ds.border}`, background: flt === k ? ds.teal : '#fff', color: flt === k ? '#fff' : ds.dark, fontSize: 13, cursor: 'pointer' }}>
              {label}{data ? ` · ${data.counts[k] ?? 0}` : ''}
            </button>
          ))}
          <span style={{ flex: 1 }} />
          <select aria-label="Period" style={input} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 12 months</option>
          </select>
        </div>
        {err && <p role="alert" style={{ color: '#B42318', fontSize: 13 }}>{err}</p>}
        <div style={card}>
          {!data && busy && <p style={{ padding: 16, margin: 0, fontSize: 13, color: ds.gray }}><Loading icon="chat" text="Loading results…" /></p>}
          {data && rows.length === 0 && (
            <p style={{ padding: 16, margin: 0, fontSize: 14, color: ds.gray }}>
              {flt === 'all' ? 'No one has taken your Business Health Check in this period yet. Results appear here as soon as someone finishes it.' : 'No results match this filter.'}
            </p>
          )}
          {rows.map((r) => (
            <button key={r.id} type="button" onClick={() => setOpen(r.id)} aria-label={`Open result for ${r.first_name}`}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '12px 16px', border: 0, borderBottom: `1px solid ${ds.border}`, background: open === r.id ? '#F0F8F7' : '#fff', cursor: 'pointer', minHeight: 56 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: ds.dark }}>{r.first_name}{r.business_name ? ` · ${r.business_name}` : ''}</span>
                <span style={{ fontSize: 12, color: ds.gray }}>{ago(r.created_at)}</span>
              </div>
              <div style={{ fontSize: 12, color: ds.gray, margin: '2px 0 6px' }}>
                {r.score}/100 · {r.band_name}{r.leaks.length ? ` · biggest leak: ${r.leaks[0].name}` : ''}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Tag tone={r.priority}>{PRIORITY[r.priority] || r.priority}</Tag>
                <Tag tone="info">{TYPES[r.business_type] || r.business_type}</Tag>
                <Tag tone={r.status === 'Booked' ? 'good' : 'nurture'}>{r.status}</Tag>
                {!r.emailed && <Tag tone="warm">Report not sent</Tag>}
              </div>
            </button>
          ))}
          {data?.has_more && (
            <div style={{ padding: 12, textAlign: 'center' }}>
              <button type="button" disabled={busy} onClick={() => load(rows.length)}
                style={{ minHeight: 40, padding: '8px 16px', borderRadius: ds.radius.sm, border: `1px solid ${ds.teal}`, background: '#fff', color: ds.teal, fontWeight: 600, cursor: 'pointer' }}>
                {busy ? 'Loading…' : 'Show more'}
              </button>
            </div>
          )}
        </div>
      </div>
      {open && <Detail key={open} id={open} onClose={() => setOpen(null)} onOpenLead={onOpenLead} />}
    </div>
  )
}
