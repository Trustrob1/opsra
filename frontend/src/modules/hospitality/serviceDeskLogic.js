// SERVICES-1: small pieces of the desk's laundry screens, kept apart so they can be tested.
export const READY_LAUNDRY = ['Shirt', 'Trousers', 'Native wear', 'Dress', 'Underwear']

export const findGuests = (guests, q) => {
  const needle = String(q || '').trim().toLowerCase()
  if (!needle) return guests
  return guests.filter((g) => [g.room, g.guest_name].some((x) => String(x || '').toLowerCase().includes(needle)))
}

export const pickedLines = (service, qty) => (service?.items || []).filter((i) => qty[i.name] > 0).map((i) => ({ name: i.name, quantity: qty[i.name], price_kobo: i.price_kobo }))

export function totalKobo(service, qty) {
  if (!service) return 0
  if (service.price_mode === 'flat') return Number(service.flat_price_kobo) || 0
  return pickedLines(service, qty).reduce((n, l) => n + l.price_kobo * l.quantity, 0)
}

export const kindOf = (name) => (/car.?wash/i.test(name) ? 'car_wash' : /laundry|wash.*cloth|dry.?clean/i.test(name) ? 'laundry' : 'other')

export const WHEN = [['now', 'Now'], ['this_evening', 'This evening'], ['tomorrow', 'Tomorrow']]

/** Turns the typed rows into what the server takes, or says what is missing. */
export function cleanService(card) {
  const name = card.name.trim()
  if (!name) return { error: 'Give every service a name.' }
  const items = []
  for (const r of card.items) {
    const item = r.name.trim()
    const price = Number(String(r.price).replace(/,/g, ''))
    if (!item && !String(r.price).trim()) continue
    if (!item) return { error: `${name}: one price has no item name.` }
    if (!(price > 0)) return { error: `${name}: enter a price for ${item}, or remove it.` }
    if (items.some((i) => i.name.toLowerCase() === item.toLowerCase())) return { error: `${name}: ${item} is listed twice.` }
    items.push({ name: item, price_kobo: Math.round(price * 100) })
  }
  if (!items.length) return { error: `${name}: add at least one item with its price.` }
  return { name, items }
}
