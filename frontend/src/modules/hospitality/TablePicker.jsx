/**
 * frontend/src/modules/hospitality/TablePicker.jsx
 * POS stage 2: where is the order for? Table tiles (free, ready, not sent...), checked-in rooms for delivery, or no table.
 * A free one starts an order, a busy one opens it. Used by the order taker's screen and by "New order".
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { Segmented } from './toolbarUi'
import { TILE } from './takeLogic'
import { getFloor, createOrder, hospError, toNaira } from '../../services/hospitality.service'

const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h` }
const first = (name) => String(name || '').split(' ')[0]

function Pill({ k }) {
  const [words, fg, bg] = TILE[k]
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 12, padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{words}</span>
}

export default function TablePicker({ property, point, info, preferRooms, phone, onOpen, tick }) {
  const [floor, setFloor] = useState(null)
  const [mode, setMode] = useState(preferRooms ? 'rooms' : 'tables')
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const load = useCallback(() => getFloor(property.id).then(setFloor).catch((e) => setFail(hospError(e))), [property.id])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 20000); return () => clearInterval(t) }, [load, tick])
  const canRooms = !!info?.rooms
  const rooms = canRooms && mode === 'rooms'
  const needPoint = !!info?.chosen && !point
  const needle = q.trim().toLowerCase()
  const has = (...v) => !needle || v.join(' ').toLowerCase().includes(needle)
  const tables = (floor?.tables || []).filter((t) => (!point || t.section_id === point.id) && has(t.name, t.order?.taken_by))
  const guests = (floor?.rooms || []).filter((g) => has(g.room, g.guest_name))
  const start = async (body) => {
    setBusy(true); setFail('')
    try { const o = await createOrder(property.id, { ...body, ...(name.trim() ? { guest_name: name.trim() } : {}) }); onOpen(o.id, true) } catch (e) { setFail(hospError(e)); setBusy(false); load() }
  }
  const atPoint = point ? { section_id: point.id } : {}
  const tile = { textAlign: 'left', font: 'inherit', cursor: 'pointer', borderRadius: 12, padding: 12, minHeight: 94, display: 'flex', flexDirection: 'column', gap: 3 }
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {canRooms && <Segmented label="Where to" grow={phone} items={[['tables', 'Tables'], ['rooms', 'Room delivery']]} value={mode} onChange={setMode} />}
      <div style={{ position: 'relative' }}>
        <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
        <input aria-label={rooms ? 'Find a room or guest' : 'Find a table'} placeholder={rooms ? 'Room or guest' : 'Find a table'} value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box', paddingLeft: 36 }} />
      </div>
      {!floor ? <div style={{ color: ds.gray }}><Loading list /></div> : rooms ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {guests.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>{needle ? 'No checked-in guest matches that.' : 'No guest is checked in right now.'}</p>}
          {guests.map((g) => (
            <button key={g.reservation_id} type="button" disabled={busy} onClick={() => (g.order ? onOpen(g.order.id, false) : start({ outlet: 'room_service', reservation_id: g.reservation_id }))}
              style={{ display: 'flex', alignItems: 'center', gap: 14, minHeight: 56, padding: '0 14px', border: `1px solid ${ds.border}`, borderRadius: 12, background: '#fff', cursor: 'pointer', font: 'inherit', textAlign: 'left' }}>
              <strong style={{ fontSize: 17, color: ds.dark, minWidth: 38 }}>{g.room}</strong>
              <span style={{ flex: 1, color: ds.dark, fontWeight: 600 }}>{g.guest_name}</span>
              {g.order && <Pill k={g.order.state === 'ready' ? 'ready' : 'kitchen'} />}
            </button>))}
        </div>
      ) : (
        <>
          {tables.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>{needle ? 'No table matches that.' : 'No tables here yet.'}</p>}
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: `repeat(auto-fill, minmax(${phone ? 140 : 150}px, 1fr))` }}>
            {tables.map((t) => {
              const o = t.order
              const [, , , bg, line] = TILE[o ? o.state : 'free']
              return (
                <button key={t.id} type="button" disabled={busy || (!o && needPoint)} onClick={() => (o ? onOpen(o.id, false) : start({ outlet: 'restaurant', table_id: t.id }))} style={{ ...tile, background: bg, border: `1px solid ${line}` }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}><strong style={{ fontSize: 17, color: ds.dark }}>{t.name}</strong><Pill k={o ? o.state : 'free'} /></span>
                  <span style={{ color: ds.gray, fontSize: 13 }}>{o ? [first(o.taken_by), ago(o.opened_at)].filter(Boolean).join(' · ') : [!point && t.section_name, t.seats && `${t.seats} seats`].filter(Boolean).join(' · ')}</span>
                  {o && <strong style={{ color: ds.dark, fontSize: 15 }}>{naira(toNaira(o.total_kobo))}</strong>}
                </button>)
            })}
          </div>
        </>)}
      <input aria-label="Guest name (optional)" placeholder="Guest name (optional)" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} style={{ ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box', ...(rooms ? { display: 'none' } : {}) }} />
      {!rooms && <button type="button" style={disabled({ ...btnG, minHeight: 46, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }, busy || needPoint)} disabled={busy || needPoint} onClick={() => start({ outlet: 'restaurant', ...atPoint })}><Plus size={16} aria-hidden="true" />No table (counter or takeaway)</button>}
    </div>)
}
