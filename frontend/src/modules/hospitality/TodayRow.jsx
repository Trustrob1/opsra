/**
 * frontend/src/modules/hospitality/TodayRow.jsx
 * The small status chips shared by the hotel lists. (The Today screen itself is TodayBoard.jsx.)
 */
const TONE = { ok: ['#136B3A', '#DDF3E6'], warn: ['#8A5A00', '#FFF1D6'], bad: ['#9B1C1C', '#FBE4E4'], info: ['#1B43B8', '#E8EEFD'] }

export function Chip({ tone = 'info', children }) {
  const [fg, bg] = TONE[tone]
  return <span style={{ display: 'inline-block', fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: bg, color: fg, whiteSpace: 'nowrap' }}>{children}</span>
}

/** BOOKING-FLOW-2b — the "Group" chip opens the whole group (who has paid, reminders, release). It sits inside a tap-to-open row, so it stops that tap. */
export function GroupChip({ id, onOpenGroup }) {
  const go = (e) => { e.stopPropagation(); onOpenGroup(id) }
  return <span role="button" tabIndex={0} aria-label="Open the whole group booking" onClick={go} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e) } }}
    style={{ display: 'inline-block', fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: '#E8EEFD', color: '#1B43B8', whiteSpace: 'nowrap', cursor: 'pointer', textDecoration: 'underline' }}>Group · open</span>
}
