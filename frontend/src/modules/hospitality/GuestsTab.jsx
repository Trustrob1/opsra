/**
 * BRANCHES-3c — Guests: one line per person with a tag for each branch they stayed at, a branch filter and search.
 * Choosing a guest shows their stays; a stay opens its booking. Limited staff get only their own branches from the server.
 */
import { useEffect, useState } from 'react'
import { CalendarPlus } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { inp, btnG, btnP, errBox, disabled, nairaShort } from '../inventory/stockUi'
import { getGuests, getReservation, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { branchColour } from './branchColours'

const money = (k) => nairaShort(toNaira(k))

export default function GuestsTab({ onOpen, onRebook }) {
  const [busy, setBusy] = useState(false)
  const again = async (g) => {          // REBOOK-1: their ID details come from the latest stay; name and phone are enough if that fails
    setBusy(true)
    let last = null
    try { last = await getReservation(g.history[0].reservation_id) } catch { /* fall back to what the list shows */ }
    setBusy(false)
    onRebook(last || { guest_name: g.name, guest_phone: g.phone, guest_email: g.email })
  }
  const [branch, setBranch] = useState('')
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(-1)
  const [err, setErr] = useState('')

  useEffect(() => { const t = setTimeout(() => { setQ(typed.trim()); setPage(1) }, 350); return () => clearTimeout(t) }, [typed])
  useEffect(() => {
    let live = true
    getGuests({ property_id: branch || undefined, q: q || undefined, page })
      .then((r) => { if (live) { setData(r); setErr(''); setOpen(-1) } })
      .catch((e) => { if (live) setErr(hospError(e)) })
    return () => { live = false }
  }, [branch, q, page])

  const branches = data?.branches || []
  const at = (id) => branches.findIndex((b) => b.id === id)
  const nameOf = (id) => branches[at(id)]?.name || ''
  const tag = (id, text) => {
    const c = branchColour(at(id))
    return <span key={id} style={{ padding: '3px 10px', borderRadius: 999, background: c.bg, color: c.ink, fontSize: 12.5, fontWeight: 700 }}>{text}</span>
  }
  const chip = (id, label) => (
    <button key={id || 'all'} type="button" aria-pressed={branch === id} onClick={() => { setBranch(id); setPage(1) }}
      style={{ minHeight: 40, padding: '0 16px', borderRadius: 999, border: `1.5px solid ${branch === id ? ds.teal : ds.border}`, background: branch === id ? ds.teal : '#fff', color: branch === id ? '#fff' : ds.dark, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: ds.fontDm }}>{label}</button>
  )

  return (
    <div style={{ padding: 14, fontFamily: ds.fontDm }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {branches.length > 1 && <>{chip('', 'All branches')}{branches.map((b) => chip(b.id, b.name))}</>}
        <input aria-label="Search guests by name or phone" style={{ ...inp, maxWidth: 260, marginLeft: 'auto' }} placeholder="Search name or phone" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {!data ? (!err && <Loading list />) : data.guests.length === 0 ? (
        <p style={{ color: ds.gray }}>{q || branch ? 'No guest matches this.' : 'Guests show here after their first check-in.'}</p>
      ) : (
        <>
          <div style={{ border: `1px solid ${ds.border}`, borderRadius: 14, overflow: 'hidden', background: '#fff' }}>
            {data.guests.map((g, i) => (
              <div key={`${g.phone || g.email || g.name}-${i}`} style={{ borderTop: i ? `1px solid ${ds.border}` : 0 }}>
                <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', width: '100%', textAlign: 'left', border: 0, background: open === i ? '#F1F6FF' : '#fff', padding: '12px 16px', cursor: 'pointer', fontFamily: ds.fontDm }}>
                  <span style={{ flex: '1 1 180px' }}><span style={{ display: 'block', fontWeight: 700, color: ds.dark, fontSize: 15 }}>{g.name || 'Guest'}</span><span style={{ color: ds.gray, fontSize: 13 }}>{g.phone || g.email || 'No phone'}</span></span>
                  <span style={{ flex: '2 1 220px', display: 'flex', gap: 6, flexWrap: 'wrap' }}>{g.branches.map((b) => tag(b.property_id, `${b.name} ×${b.stays}`))}</span>
                  <span style={{ flex: '0 0 120px', color: ds.dark, fontSize: 14 }}>{niceDay(g.last_visit)}<span style={{ display: 'block', color: ds.gray, fontSize: 12.5 }}>last visit</span></span>
                  <span style={{ flex: '0 0 60px', color: ds.dark, fontWeight: 700 }}>{g.stays}<span style={{ display: 'block', color: ds.gray, fontSize: 12.5, fontWeight: 400 }}>{g.stays === 1 ? 'stay' : 'stays'}</span></span>
                  <span style={{ flex: '0 0 100px', color: ds.dark, fontWeight: 800 }}>{money(g.paid_kobo)}<span style={{ display: 'block', color: ds.gray, fontSize: 12.5, fontWeight: 400 }}>paid</span></span>
                </button>
                {open === i && (
                  <div style={{ padding: '0 16px 10px', background: '#F1F6FF' }}>
                    {onRebook && <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44, marginBottom: 8 }} disabled={busy} onClick={() => again(g)}><CalendarPlus size={16} aria-hidden="true" />Book again</button>}
                    {g.history.map((h) => (
                      <button key={h.reservation_id} type="button" onClick={() => onOpen(h.reservation_id, h.property_id)}
                        style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', width: '100%', textAlign: 'left', border: 0, borderTop: `1px solid ${ds.border}`, background: 'transparent', padding: '8px 0', minHeight: 44, cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, fontSize: 14 }}>
                        {tag(h.property_id, nameOf(h.property_id))}
                        <span style={{ flex: 1 }}>{niceDay(h.check_in)}{h.room ? ` · Room ${h.room}` : ''} · {h.short_stay ? 'short stay' : 'night stay'}</span>
                        <b>{money(h.paid_kobo)}</b>
                      </button>
                    ))}
                    {g.stays > g.history.length && <p style={{ color: ds.gray, fontSize: 13, margin: '6px 0 0' }}>Showing the latest {g.history.length} of {g.stays} stays.</p>}
                  </div>
                )}
              </div>
            ))}
          </div>
          {data.pages > 1 && (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'flex-end', marginTop: 12 }}>
              <span style={{ color: ds.gray, fontSize: 13.5 }}>Page {data.page} of {data.pages} · {data.total} guests</span>
              <button type="button" style={disabled(btnG, data.page <= 1)} disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
              <button type="button" style={disabled(btnG, data.page >= data.pages)} disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>Next</button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
