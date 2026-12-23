/**
 * frontend/src/modules/hospitality/IdTypeSelect.jsx
 * The ID types a guest can show, as one dropdown for short stays, night bookings and check-in.
 */
const ID_TYPES = ['NIN', 'Driver’s licence', 'International passport', 'Voter’s card', 'Other']

export default function IdTypeSelect({ id, value, onChange, style }) {
  return (
    <select id={id} style={style} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose</option>
      {ID_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
    </select>
  )
}
