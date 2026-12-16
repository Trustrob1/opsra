/** HR-5 — Lead Assignment › who answers new leads, taken from an HR department's published roster. */
import { ds } from '../../utils/ds'

const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const box = { background: '#FFFFFF', border: '1px solid #E1E5EC', borderRadius: 12, padding: '18px 22px', marginBottom: 20 }
const dayName = (ymd) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

export default function RosterCard({ roster, busy, onPick }) {
  if (!roster || roster.available === false) return null
  const chosen = roster.department_id || ''
  const dept = roster.departments.find((d) => d.id === chosen)
  const week = roster.grid?.[0]?.cells || []
  const gaps = (roster.gaps || []).slice(0, 4)
  const tag = !chosen ? null : roster.filled
    ? { text: 'Using the HR roster', bg: '#E8F8EE', color: '#136C33' }
    : { text: 'Roster not filled in this week', bg: '#FFF3E0', color: '#9A4D00' }

  return (
    <div style={box}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <h3 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 14, color: '#1B1F28', margin: 0 }}>Who answers new leads</h3>
        {tag && <span style={{ background: tag.bg, color: tag.color, borderRadius: 999, padding: '3px 12px', fontSize: 12.5, fontWeight: 700 }}>{tag.text}</span>}
      </div>
      <p style={{ fontSize: 13, color: '#5B6270', margin: '8px 0 12px' }}>
        Reps who are rostered for the time a lead arrives and are not on leave. Leads go to the least busy of them. Reps do not need to clock in.
      </p>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 700, flexWrap: 'wrap' }}>
        Roster of
        <select value={chosen} disabled={busy} onChange={(e) => onPick(e.target.value || null)}
          style={{ minHeight: 36, padding: '0 10px', border: '1px solid #E1E5EC', borderRadius: 8, fontFamily: 'inherit', fontSize: 13.5 }}>
          <option value="">Not used: shift windows only</option>
          {roster.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>

      {chosen && !roster.filled && (
        <div style={{ marginTop: 12, background: '#FFF8EC', color: '#7A4A00', borderRadius: 8, padding: '9px 12px', fontSize: 13 }}>
          The {dept?.name} roster has nothing published for this week, so the backup windows below answer leads until it is.
        </div>
      )}

      {chosen && roster.filled && (
        <>
          <div style={{ marginTop: 14, fontSize: 13 }}>
            <b>On now:</b> {roster.on_now.length ? roster.on_now.map((p) => p.name).join(', ') : <span style={{ color: '#9A4D00' }}>nobody rostered, so the backup windows answer</span>}
          </div>
          <div style={{ marginTop: 12, overflowX: 'auto' }}>
            <div style={{ minWidth: 420 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '120px repeat(7, 1fr)', gap: 3, fontSize: 11.5, color: '#5B6270', marginBottom: 3 }}>
                <span />{DAY.map((d) => <span key={d} style={{ textAlign: 'center' }}>{d}</span>)}
              </div>
              {roster.grid.map((p) => (
                <div key={p.id} style={{ display: 'grid', gridTemplateColumns: '120px repeat(7, 1fr)', gap: 3, marginBottom: 3, alignItems: 'center', fontSize: 12.5 }}>
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                  {p.cells.map((c) => (
                    <span key={c.day} title={c.leave ? 'On leave' : c.shift ? 'Rostered' : 'Not rostered'}
                      style={{ height: 16, borderRadius: 4, background: c.leave ? '#FAC775' : c.shift ? '#9FE1CB' : '#F1F3F7' }} />
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div style={{ fontSize: 11.5, color: '#5B6270', marginTop: 6 }}>
            <span style={{ display: 'inline-block', width: 9, height: 9, background: '#9FE1CB', borderRadius: 2 }} /> rostered{' '}
            <span style={{ display: 'inline-block', width: 9, height: 9, background: '#FAC775', borderRadius: 2, marginLeft: 8 }} /> on leave, gets no leads
          </div>
          {week.length > 0 && gaps.length > 0 && (
            <div style={{ marginTop: 12, background: '#FFF8EC', color: '#7A4A00', borderRadius: 8, padding: '9px 12px', fontSize: 13 }}>
              Nobody is rostered: {gaps.map((g) => `${dayName(g.day)} ${g.from} to ${g.to}`).join(', ')}{roster.gaps.length > gaps.length ? ` and ${roster.gaps.length - gaps.length} more` : ''}. The backup windows answer then.
            </div>
          )}
        </>
      )}
    </div>
  )
}
