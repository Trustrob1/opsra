/**
 * frontend/src/modules/hospitality/BookingsTab.jsx
 * DASH-2 — Reservations > Bookings: one place for every list of bookings. The chips replace the old All bookings,
 * Reserved rooms and Groups tabs.
 */
import { useState } from 'react'
import { pill } from './tabPill'
import { Badge } from './PendingBadge'
import AllBookings from './AllBookings'
import ReservedRooms from './ReservedRooms'
import GroupsList from './GroupsList'

const VIEWS = [['all', 'All'], ['waiting', 'Not checked in'], ['house', 'In house'], ['done', 'Checked out'], ['off', 'Cancelled'], ['groups', 'Groups']]

export default function BookingsTab({ property, view, setView, initial, groupsView, holdsEnded, canAct, refreshKey, onOpen, onOpenGroup, onChanged }) {
  const [opened] = useState(initial)
  const views = view === 'stayed' ? [...VIEWS, ['stayed', 'Stayed in these dates']] : VIEWS
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div role="group" aria-label="Show bookings" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {views.map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} style={{ ...pill(view === k), display: 'inline-flex', alignItems: 'center' }} onClick={() => setView(k)}>{l}{k === 'groups' && <Badge n={holdsEnded || 0} />}</button>)}
      </div>
      {view === 'waiting' ? <ReservedRooms property={property} canAct={canAct} refreshKey={refreshKey} onOpen={onOpen} onOpenGroup={onOpenGroup} onChanged={onChanged} />
        : view === 'groups' ? <GroupsList key={groupsView} property={property} refreshKey={refreshKey} initialView={groupsView} canAct={canAct} onOpenGroup={onOpenGroup} />
          : <AllBookings property={property} status={view} initial={opened} refreshKey={refreshKey} onOpen={onOpen} onOpenGroup={onOpenGroup} />}
    </div>
  )
}
