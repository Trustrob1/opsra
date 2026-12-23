/**
 * frontend/src/modules/hospitality/ShortStayDesk.jsx
 * SHORT-STAY-2b — the short-stay part of Front desk: how the rooms are used now, a card with a countdown for each short stay,
 * rooms being cleaned after one, and each room's day as a timeline. Nothing shows for a hotel that does not sell short stays.
 * Check out opens the booking: time over is put on the bill there, before the money is asked for.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import { getShortStayToday, addShortStayTime, hospError, toNaira } from '../../services/hospitality.service'
import { clockText, countdown, timelineRange, hourLabel } from './shortStayLogic'

const money = (kobo) => nairaShort(toNaira(kobo))
const chip = (bg, ink) => ({ padding: '5px 12px', borderRadius: 999, background: bg, color: ink, fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' })
const BAR = { short: ['#2467E3', 'Short stay'], over: ['#C0392B', 'Over time'], cleaning: ['#E3A21A', 'Cleaning'], night: ['#8B93A3', 'Night stay'] }
const small = { ...btnG, minHeight: 38, padding: '0 14px', fontSize: 13.5 }

export default function ShortStayDesk({ propertyId, floor, canAct, refreshKey, onOpen, onChanged }) {
  const [v, setV] = useState(null)
  const [err, setErr] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [asking, setAsking] = useState('')        // the stay an hour is being added to
  const [busy, setBusy] = useState(false)
  const [rowErr, setRowErr] = useState({})
  const [allRooms, setAllRooms] = useState(false)

  const load = useCallback(() => getShortStayToday(propertyId).then((x) => { setV(x); setErr('') }).catch((e) => setErr(hospError(e))), [propertyId])
  useEffect(() => { load() }, [load, refreshKey])
  const off = v?.on === false               // a hotel without short stays is not asked again and again
  useEffect(() => {
    if (off) return undefined
    const t = setInterval(() => { setNow(Date.now()); if (!document.hidden) load() }, 30000)
    return () => clearInterval(t)
  }, [load, off])

  if (!v) return err ? <div style={{ ...errBox, margin: 10 }} role="alert">Short stays could not be loaded: {err}</div> : null
  if (!v.on) return null
  const onFloor = (rows) => (floor ? rows.filter((r) => r.floor === floor) : rows)
  const stays = onFloor(v.stays), cleaning = onFloor(v.cleaning)
  const rooms = onFloor(v.rooms).filter((r) => allRooms || r.bars.some((b) => b.kind !== 'night'))

  const addHour = async (s) => {
    setBusy(true); setRowErr({})
    try { await addShortStayTime(s.id, 1); setAsking(''); await load(); onChanged() } catch (e) { setRowErr({ [s.id]: hospError(e) }) } finally { setBusy(false) }
  }

  const [from, to] = timelineRange(rooms, v.day_start)
  const zero = new Date(v.day_start).getTime()
  const pos = (t) => Math.min(100, Math.max(0, (((new Date(t).getTime() - zero) / 3600000 - from) / (to - from)) * 100))
  const nowPct = (((now - zero) / 3600000 - from) / (to - from)) * 100
  const ticks = Array.from({ length: Math.floor((to - from) / 2) + 1 }, (_, i) => from + i * 2)

  return (
    <section aria-label="Short stays" style={{ background: '#F6F7FA', padding: 12, display: 'grid', gap: 12, borderBottom: `1px solid ${ds.border}`, fontFamily: ds.fontDm }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 16, color: ds.dark, marginRight: 'auto' }}>Short stays</h2>
        <span style={chip('#DDF3E6', '#136B3A')}>Vacant {v.counts.vacant}</span>
        <span style={chip('#E4EDFD', '#1F54B8')}>Short stays {v.counts.short}</span>
        <span style={chip('#fff', ds.dark)}>Night stays {v.counts.night}</span>
        <span style={chip('#FFF1D6', '#8A5A00')}>Cleaning {v.counts.cleaning}</span>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}

      {stays.length + cleaning.length === 0 ? <div style={{ ...card, color: ds.gray }}>No short stay is running now.</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
          {stays.map((s) => {
            const c = countdown(s, now)
            const ink = c.over ? '#9B1C1C' : c.soon ? '#8A5A00' : ds.dark
            return (
              <article key={s.id} style={{ ...card, border: c.over ? '2px solid #C0392B' : `1px solid ${ds.border}`, display: 'grid', gap: 6, alignContent: 'start' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <b style={{ fontSize: 17, color: ds.dark }}>Room {s.number}</b><span style={{ fontSize: 12.5, color: ds.gray, marginRight: 'auto' }}>{s.type_name}</span>
                  <span style={c.over ? chip('#FBE4E4', '#9B1C1C') : chip('#E4EDFD', '#1F54B8')}>{c.over ? 'Over time' : 'Short stay'}</span>
                </div>
                <div style={{ fontSize: 13.5, color: ds.gray }}>{s.guest_name} · {c.over ? `ended ${clockText(s.end_at)}` : `${clockText(s.start_at)} to ${clockText(s.end_at)}`}</div>
                <div style={{ fontSize: 22, fontWeight: 800, color: ink }}>{c.label}</div>
                {c.over ? <div style={{ fontSize: 13, color: ds.gray }}>{s.over_kobo > 0 ? `Extra time so far: ${money(s.over_kobo)} before tax` : s.extra_hour_kobo > 0 ? `Inside the ${s.grace_minutes}-minute grace` : 'No price is set for extra time'}</div>
                  : <div style={{ height: 8, borderRadius: 999, background: '#EEF1F5', overflow: 'hidden' }} aria-hidden="true"><div style={{ width: `${c.pct}%`, height: '100%', background: c.soon ? '#E3A21A' : '#2467E3' }} /></div>}
                {s.balance_kobo > 0 && <div style={{ fontSize: 13.5, color: '#9B1C1C', fontWeight: 700 }}>Still owing {money(s.balance_kobo)}</div>}
                {rowErr[s.id] && <div style={errBox} role="alert">{rowErr[s.id]}</div>}
                {asking === s.id ? (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
                    <span style={{ fontSize: 13.5, color: ds.dark, fontWeight: 600 }}>Add 1 hour for {money(s.extra_hour_kobo)}?</span>
                    <button type="button" style={disabled({ ...btnP, minHeight: 38 }, busy)} disabled={busy} onClick={() => addHour(s)}>{busy ? 'Adding…' : 'Add'}</button>
                    <button type="button" style={small} disabled={busy} onClick={() => setAsking('')}>No</button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                    {canAct && <button type="button" style={c.over ? { ...btnP, minHeight: 38 } : small} onClick={() => onOpen(s.id, 'checkout')}>Check out</button>}
                    {canAct && s.extra_hour_kobo > 0 && <button type="button" style={small} onClick={() => { setAsking(s.id); setRowErr({}) }}>Add an hour</button>}
                    <button type="button" style={small} onClick={() => onOpen(s.id, '')}>Open</button>
                  </div>)}
              </article>)
          })}
          {cleaning.map((r) => (
            <article key={r.unit_id} style={{ ...card, display: 'grid', gap: 6, alignContent: 'start' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <b style={{ fontSize: 17, color: ds.dark }}>Room {r.number}</b><span style={{ fontSize: 12.5, color: ds.gray, marginRight: 'auto' }}>{r.type_name}</span>
                <span style={chip('#FFF1D6', '#8A5A00')}>Cleaning</span>
              </div>
              <div style={{ fontSize: 13.5, color: ds.gray }}>Last guest left {clockText(r.left_at)}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: '#8A5A00' }}>{new Date(r.ready_at).getTime() > now ? `Ready about ${clockText(r.ready_at)}` : 'Waiting for housekeeping'}</div>
            </article>))}
        </div>)}

      <div style={{ ...card, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5, color: ds.gray }}>
          <b style={{ fontSize: 15, color: ds.dark, marginRight: 'auto' }}>Today at a glance</b>
          {Object.values(BAR).map(([colour, label]) => <span key={label}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: colour, marginRight: 5 }} />{label}</span>)}
          <button type="button" style={{ ...small, minHeight: 32 }} aria-pressed={allRooms} onClick={() => setAllRooms((x) => !x)}>{allRooms ? 'Short-stay rooms only' : 'Show all rooms'}</button>
        </div>
        {rooms.length === 0 ? <p style={{ color: ds.gray, margin: '12px 0 0' }}>No room has had a short stay today.</p> : (
          <div style={{ overflowX: 'auto', marginTop: 12 }}>
            <div style={{ minWidth: 560 }}>
              <div style={{ position: 'relative', height: 18, marginLeft: 72, fontSize: 12, color: ds.gray }}>
                {ticks.map((h) => <span key={h} style={{ position: 'absolute', left: `${((h - from) / (to - from)) * 100}%`, transform: h === from ? 'none' : h === to ? 'translateX(-100%)' : 'translateX(-50%)', whiteSpace: 'nowrap' }}>{hourLabel(h)}</span>)}
              </div>
              <div style={{ maxHeight: 340, overflowY: 'auto' }}>
                {rooms.map((r) => (
                  <div key={r.unit_id} style={{ display: 'flex', alignItems: 'center', marginTop: 6 }}>
                    <div style={{ width: 72, flex: 'none', fontSize: 13.5, fontWeight: 700, color: ds.dark, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{r.number}</div>
                    <div style={{ position: 'relative', flex: 1, height: 28, background: '#F6F7FA', borderRadius: 8 }}>
                      {r.bars.map((b) => { const left = pos(b.from), width = pos(b.to) - left; return width <= 0 ? null : (
                        <button key={`${b.reservation_id}-${b.kind}`} type="button" title={`${BAR[b.kind][1]} · ${b.name || ''} · ${clockText(b.from)} to ${clockText(b.to)}`}
                          aria-label={`Room ${r.number}: ${BAR[b.kind][1]}, ${b.name || ''}, ${clockText(b.from)} to ${clockText(b.to)}`} onClick={() => onOpen(b.reservation_id, '')}
                          style={{ position: 'absolute', left: `${left}%`, width: `${width}%`, minWidth: 4, top: 4, bottom: 4, border: 0, padding: 0, borderRadius: 5, background: BAR[b.kind][0], cursor: 'pointer' }} />) })}
                      {nowPct >= 0 && nowPct <= 100 && <span aria-hidden="true" style={{ position: 'absolute', left: `${nowPct}%`, top: -3, bottom: -3, width: 2, background: ds.dark }} />}
                    </div>
                  </div>))}
              </div>
              <div style={{ fontSize: 12, fontWeight: 700, color: ds.dark, marginTop: 6 }}>Black line: now, {clockText(now)}</div>
            </div>
          </div>)}
      </div>
    </section>
  )
}
