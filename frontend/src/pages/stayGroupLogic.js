/**
 * frontend/src/pages/stayGroupLogic.js
 * ONLINE-GROUP-1 - the sums and small rules behind the "several rooms" booking, kept apart from the screen so they can be tested.
 * Money is kobo. `types` are the room types from the search; `qty` is how many of each the guest chose: { [typeId]: n }.
 */

export const countRooms = (qty) => Object.values(qty || {}).reduce((a, n) => a + (Number(n) || 0), 0)

// one entry per chosen room, in the order the room types are listed
export const roomsFrom = (types, qty) => {
  const out = []
  for (const t of types || []) {
    for (let i = 0; i < (Number(qty?.[t.id]) || 0); i += 1) out.push({ type: t })
  }
  return out
}

// how many more of this room type the guest may add: the hotel's room limit and what is left both count
export const canAddMore = (types, qty, t, maxRooms) => {
  const have = Number(qty?.[t.id]) || 0
  const left = t.left == null ? 20 : Number(t.left)
  return t.available !== false && have < left && countRooms(qty) < (Number(maxRooms) || 5)
}

export const dueFor = (rooms, kind) => rooms.reduce((a, r) => a + (kind === 'full' ? Number(r.type.total_kobo) || 0 : Math.min(Number(r.type.total_kobo) || 0, Number(r.type.deposit_kobo) || 0)), 0)
export const totalFor = (rooms) => rooms.reduce((a, r) => a + (Number(r.type.total_kobo) || 0), 0)

// "08031112222" or "me@mail.com" in one box -> the right field
export const splitContact = (v) => {
  const s = String(v || '').trim()
  if (!s) return {}
  return s.includes('@') ? { guest_email: s } : { guest_phone: s }
}

// the guests the search asked for, shared across the rooms and kept inside what each room sleeps
export const guestsPerRoom = (rooms, adults, children) => {
  const n = Math.max(1, rooms.length)
  const total = Math.max(1, (Number(adults) || 1) + (Number(children) || 0))
  return rooms.map((r) => {
    const cap = Math.max(1, Number(r.type.max_guests) || 1)
    return { adults: Math.max(1, Math.min(cap, Math.ceil(total / n))), children: 0 }
  })
}

export const buildHold = ({ rooms, names, contacts, adults, children, check_in, check_out, who_pays, name, phone, email, note, pay, method, src }) => {
  const g = guestsPerRoom(rooms, adults, children)
  return {
    check_in, check_out, who_pays, name: name.trim(), phone: phone.trim(), email: email.trim(), note: note || undefined, pay, method, src: src || undefined,
    rooms: rooms.map((r, i) => ({ room_type: r.type.id, adults: g[i].adults, children: g[i].children,
      guest_name: String(names?.[i] || '').trim() || undefined, ...(who_pays === 'guests' ? splitContact(contacts?.[i]) : {}) })),
  }
}

// a room's state on the booker's page, in plain words
export const roomState = (r) => {
  if (r.status === 'cancelled') return { text: 'Removed', tone: 'gray' }
  if (r.status === 'confirmed') return { text: 'Paid', tone: 'green' }
  const p = r.payment
  if (p?.claimed) return { text: 'Says paid, hotel checking', tone: 'amber' }
  if (p?.status === 'expired' || p?.status === 'cancelled') return { text: 'Released', tone: 'gray' }
  return { text: 'Waiting for payment', tone: 'amber' }
}
