/** CAUTION-1: rooms waiting to be looked at before a guest leaves, and damage waiting for a manager. */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card } from '../inventory/stockUi'
import { getRoomChecks } from '../../services/hospitality.service'
import { RoomCheckActions } from './CautionUi'

export default function RoomChecks({ propertyId, onChanged }) {
  const [d, setD] = useState(null)
  const load = useCallback(() => { if (propertyId) getRoomChecks(propertyId).then(setD).catch(() => setD(null)) }, [propertyId])
  useEffect(() => { setD(null); load(); const t = setInterval(load, 20000); return () => clearInterval(t) }, [load])
  if (!d?.rows?.length) return null
  return (
    <section style={{ ...card, display: 'grid', gap: 12, borderColor: '#E5C27A', marginBottom: 14 }} aria-label="Room checks">
      <h3 style={{ margin: 0, fontSize: 16, color: ds.dark }}>Room checks before check-out ({d.rows.length})</h3>
      {d.rows.map((x) => (
        <div key={x.reservation_id} style={{ display: 'grid', gap: 8, borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
          <b style={{ color: ds.dark }}>Room {x.room} · {x.guest_name}</b>
          <RoomCheckActions reservationId={x.reservation_id} checkStatus={x.check_status} damage={x.damage} canApprove={d.can_approve}
            onDone={() => { load(); onChanged?.() }} />
        </div>))}
    </section>)
}
