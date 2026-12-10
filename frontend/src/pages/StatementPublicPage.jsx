/**
 * frontend/src/pages/StatementPublicPage.jsx
 * LEDGER-2 — /st/<token>: a guest's own statement from the hotel. What they paid, what they spent and what is left, with a
 * PDF to keep. No login, no Opsra menus; styled with the hotel's own colour. The link stops working after 30 days.
 */
import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { getPublicStatement, statementPdfUrl } from '../services/statementPublic.service'

const FONT = "'Hanken Grotesk', system-ui, -apple-system, 'Segoe UI', sans-serif"
const GREY = '#5B6270'
const naira = (kobo) => `${kobo < 0 ? '−' : ''}₦${(Math.abs(kobo) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const box = { background: '#fff', border: '1px solid #DDE1E8', borderRadius: 18, padding: '6px 16px' }

function Line({ x, coming }) {
  const paid = x.paid_kobo !== 0
  return (
    <li style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '11px 0', borderTop: '1px solid #E3E6EC', color: coming ? GREY : '#1B1F28' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: coming ? 400 : 700, fontSize: 14.5, overflowWrap: 'anywhere' }}>{x.title}</div>
        <div style={{ fontSize: 12.5, color: GREY }}>{x.date}</div>
        {x.details.map((t) => <div key={t} style={{ fontSize: 12.5, color: GREY, whiteSpace: 'pre-wrap' }}>{t}</div>)}
      </div>
      <div style={{ textAlign: 'right', flex: 'none' }}>
        <div style={{ fontWeight: 700, fontSize: 14.5, color: paid && x.paid_kobo > 0 ? '#136B3A' : 'inherit' }}>
          {paid ? `${x.paid_kobo > 0 ? '+' : ''}${naira(x.paid_kobo)}` : naira(x.charge_kobo)}</div>
        <div style={{ fontSize: 12, color: GREY }}>left {naira(x.left_kobo)}</div>
      </div>
    </li>)
}

export default function StatementPublicPage({ token }) {
  const [s, setS] = useState(null)
  const [gone, setGone] = useState('')

  useEffect(() => {
    getPublicStatement(token).then(setS).catch((e) => setGone(e?.response?.status === 404
      ? 'This link is not valid any more. Please ask the hotel to send it again.'
      : 'Could not load your statement. Please try again in a few minutes.'))
  }, [token])
  useEffect(() => { if (s) document.title = `Statement · ${s.hotel.name}` }, [s])

  const page = { minHeight: '100vh', background: '#EAEDF0', color: '#1B1F28', fontFamily: FONT, padding: '18px 14px 32px', boxSizing: 'border-box' }
  if (!s) return <main style={page}><p role={gone ? 'alert' : 'status'} style={{ maxWidth: 420, margin: '60px auto', textAlign: 'center' }}>{gone || 'Loading your statement…'}</p></main>

  const colour = s.hotel.colour
  const top = s.headline
  const t = s.totals
  return (
    <main style={page}>
      <div style={{ maxWidth: 520, margin: '0 auto', display: 'grid', gap: 12 }}>
        <header>
          {s.hotel.logo_url && <img src={s.hotel.logo_url} alt="" style={{ maxHeight: 48, maxWidth: 160, display: 'block', marginBottom: 6 }} />}
          <div style={{ fontSize: 13.5, color: GREY }}>{s.hotel.name} · Room {s.room}</div>
          <h1 style={{ margin: '4px 0 0', fontSize: 26 }}>Your statement</h1>
          <div style={{ fontSize: 13.5, color: GREY }}>{s.guest_name} · {s.stay}</div>
        </header>
        <section aria-label="Summary" style={{ background: colour, color: '#fff', borderRadius: 18, padding: 16 }}>
          <div style={{ fontSize: 13.5 }}>{top.label}</div>
          {top.kobo > 0 && <div style={{ fontSize: 34, fontWeight: 800 }}>{naira(top.kobo)}</div>}
          {top.tone === 'left' && t.set_aside_kobo > 0 && (<>
            <div style={{ fontSize: 13.5 }}>{naira(t.set_aside_kobo)} of it is for your nights still to come</div>
            <div style={{ marginTop: 8, background: '#fff', color: '#136B3A', borderRadius: 10, padding: '8px 10px', fontWeight: 800 }}>
              Free to spend: {naira(t.free_kobo)}</div>
          </>)}
          <div style={{ fontSize: 12.5, marginTop: 8 }}>Bill {naira(t.charges_kobo)} · Paid in {naira(t.paid_kobo)}{t.refunded_kobo > 0 ? ` · Returned ${naira(t.refunded_kobo)}` : ''}</div>
        </section>
        <section style={box} aria-label="Items">
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{s.rows.map((x, i) => <Line key={i} x={x} />)}</ul>
          {s.coming.length > 0 && (<>
            <h2 style={{ fontSize: 13, color: GREY, margin: 0, padding: '12px 0 4px', borderTop: '2px solid #DDE1E8' }}>Nights still to come</h2>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{s.coming.map((x, i) => <Line key={i} x={x} coming />)}</ul>
          </>)}
          {s.rows.length + s.coming.length === 0 && <p style={{ color: GREY }}>Nothing on this bill yet.</p>}
        </section>
        <a href={statementPdfUrl(token)} target="_blank" rel="noopener noreferrer"
          style={{ minHeight: 52, borderRadius: 14, background: colour, color: '#fff', fontWeight: 700, fontSize: 16, textDecoration: 'none',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Download size={18} aria-hidden="true" />Download PDF</a>
        <p style={{ margin: 0, textAlign: 'center', color: GREY, fontSize: 12.5 }}>
          {s.number} · {s.made_at}{s.hotel.phone ? ` · Questions? Call ${s.hotel.phone}` : ''}</p>
      </div>
    </main>)
}
