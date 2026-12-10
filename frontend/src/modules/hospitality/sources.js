// REPORT-2: how a booking reached the hotel, named the same on every screen. "online" is set only by the public booking page.
export const SOURCE_LABELS = { walk_in: 'Walk-in', phone: 'Phone', whatsapp: 'WhatsApp', staff: 'Booked by staff', online: 'Website and links' }
export const SOURCE_KEYS = Object.keys(SOURCE_LABELS)
export const sourceLabel = (k) => SOURCE_LABELS[k] || SOURCE_LABELS.staff
