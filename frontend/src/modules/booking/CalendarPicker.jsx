/**
 * frontend/src/modules/booking/CalendarPicker.jsx
 * BOOKING-CAL-1 — month calendar with the day's times beside it (stacked on a phone).
 * BOOKING-UI-C — Opsra blue look. On a phone it opens on a week strip with a "Full month" switch;
 * on a wider screen the month grid always shows (CSS hides the strip). Times are split into Morning / Afternoon / Evening.
 * Same props as SlotPicker: `slots` are ISO UTC strings, `tz` is the IANA zone to show them in.
 * The staff-side SlotModal still uses SlotPicker; only the public booking page uses this.
 */
import { useMemo, useState } from 'react'
import { buildCalendar, dayLong, dayTitle, weekOf, shiftDay, groupTimes } from '../../utils/bookingCalendar'
import { fmtTime } from './SlotPicker'
import './booking.css'

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const freeLabel = (n) => (n ? `${n} free` : '—')
const dayAria = (key, n) => `${dayTitle(key)}, ${n ? `${n} ${n === 1 ? 'time' : 'times'} free` : 'no times'}`

const Chevron = ({ back }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d={back ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
  </svg>
)

export default function CalendarPicker({ slots = [], tz, value, onChange }) {
  const cal = useMemo(() => buildCalendar(slots, tz), [slots, tz])
  const [daySel, setDaySel] = useState(null)
  const [monthSel, setMonthSel] = useState(null)
  const [weekSel, setWeekSel] = useState(null)   // Monday key of the week shown in the strip
  const [view, setView] = useState('week')       // phone only: week | month

  if (!cal.dayKeys.length) return <p className="bk-empty">No open times in this period. Try again later or contact us.</p>
  // derived, so a reload of the slots never leaves a stale day, week or month selected
  const day = cal.byDay.has(daySel) ? daySel : cal.dayKeys[0]
  const monthKey = cal.months.some((m) => m.key === monthSel) ? monthSel : day.slice(0, 7)
  const monthIdx = cal.months.findIndex((m) => m.key === monthKey)
  const month = cal.months[monthIdx]
  const go = (n) => setMonthSel(cal.months[monthIdx + n].key)
  const first = cal.dayKeys[0], last = cal.dayKeys[cal.dayKeys.length - 1]
  const week = weekOf(weekSel && weekSel <= last && shiftDay(weekSel, 6) >= first ? weekSel : day, cal.byDay)
  const wkStart = week[0].key
  const pick = (k) => { setDaySel(k); setMonthSel(null); setWeekSel(null) }
  const groups = groupTimes(cal.byDay.get(day) || [], tz)

  return (
    <div className="bk-cal" data-view={view}>
      <div className="bk-wk">
        <div className="bk-cal-head">
          <h2>{view === 'week' ? 'Choose a day' : month.label}</h2>
          <button type="button" className="bk-link" onClick={() => setView(view === 'week' ? 'month' : 'week')}>
            {view === 'week' ? <>Full month <Chevron /></> : <><Chevron back /> This week</>}
          </button>
        </div>
        <div className="bk-wk-row">
          <button type="button" className="bk-wk-nav" aria-label="Previous week" disabled={wkStart <= first} onClick={() => setWeekSel(shiftDay(wkStart, -7))}><Chevron back /></button>
          <div className="bk-wk-days" role="group" aria-label="Pick a day this week">
            {week.map((d) => (
              <button key={d.key} type="button" className="bk-wk-day" disabled={!d.count} aria-pressed={d.key === day}
                aria-label={dayAria(d.key, d.count)} onClick={() => pick(d.key)}>
                <small>{d.wd}</small><b>{d.n}</b><span>{freeLabel(d.count)}</span>
              </button>
            ))}
          </div>
          <button type="button" className="bk-wk-nav" aria-label="Next week" disabled={shiftDay(wkStart, 6) >= last} onClick={() => setWeekSel(shiftDay(wkStart, 7))}><Chevron /></button>
        </div>
      </div>

      <div className="bk-cal-month">
        <div className="bk-cal-head">
          <h2>{month.label}</h2>
          <div className="bk-cal-nav">
            <button type="button" aria-label="Previous month" disabled={monthIdx <= 0} onClick={() => go(-1)}><Chevron back /></button>
            <button type="button" aria-label="Next month" disabled={monthIdx >= cal.months.length - 1} onClick={() => go(1)}><Chevron /></button>
          </div>
        </div>
        <div className="bk-cal-week" aria-hidden="true">{WEEK.map((w) => <span key={w}>{w}</span>)}</div>
        <div className="bk-cal-grid" role="group" aria-label="Pick a day">
          {month.cells.map((c, i) => c ? (
            <button key={c.key} type="button" className="bk-cal-day" disabled={!c.count} aria-pressed={c.key === day}
              aria-label={dayAria(c.key, c.count)} onClick={() => pick(c.key)}><b>{c.n}</b><span>{freeLabel(c.count)}</span></button>
          ) : <span key={`b${i}`} />)}
        </div>
        <div className="bk-key" aria-hidden="true">
          <span><i className="bk-key-free" />Free times</span><span><i className="bk-key-none" />No times</span><span><i className="bk-key-pick" />Your pick</span>
        </div>
      </div>

      <div className="bk-cal-times">
        <h2>{dayLong(day)}</h2>
        {groups.map((g) => (
          <div key={g.label} className="bk-tgroup">
            <p className="bk-tgroup-label">{g.label}</p>
            <div className="bk-cal-slots" role="group" aria-label={`${g.label} times`}>
              {g.items.map((t) => (
                <button key={t} type="button" className="bk-time" aria-pressed={value === t} onClick={() => onChange(t)}>{fmtTime(t, tz)}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
