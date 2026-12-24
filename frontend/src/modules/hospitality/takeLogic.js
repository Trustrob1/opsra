// POS stage 2: plain logic behind order taking (no React), so it can be tested with node.
export const NOTE_CHIPS = ['No pepper', 'Extra spicy', 'No ice', 'Takeaway']

const parts = (note) => String(note || '').split(',').map((s) => s.trim()).filter(Boolean)
export const hasChip = (note, chip) => parts(note).some((p) => p.toLowerCase() === chip.toLowerCase())
/** Tap a quick note on or off, keeping anything typed. */
export function toggleChip(note, chip) {
  const list = parts(note)
  return (hasChip(note, chip) ? list.filter((p) => p.toLowerCase() !== chip.toLowerCase()) : [...list, chip]).join(', ')
}

/** What a table tile says: [words, text colour, pill background, tile background, tile border] */
export const TILE = {
  free: ['Free', '#12684A', '#E3F4EC', '#fff', '#E4E7EE'],
  ready: ['Ready', '#12684A', '#D5EFE2', '#F0FAF5', '#9FD4BA'],
  new: ['Not sent', '#7A5300', '#FFF1D6', '#FFFAF0', '#F1D79B'],
  pay: ['To pay', '#B42318', '#FDE8E6', '#FFF8F7', '#F3C1BC'],
  kitchen: ['Order open', '#1B43B8', '#E8EFFD', '#F5F8FF', '#BCCFF5'],
  empty: ['Order open', '#1B43B8', '#E8EFFD', '#F5F8FF', '#BCCFF5'],
}

/** "Send order (3 to kitchen, 3 to bar)" counts of what has not been sent yet. */
export function sendLabel(lines) {
  const count = (bar) => lines.filter((l) => l.status === 'new' && l.outlet !== 'games' && (l.outlet === 'bar') === bar).reduce((n, l) => n + l.quantity, 0)
  const bits = [[count(false), 'kitchen'], [count(true), 'bar']].filter(([n]) => n).map(([n, to]) => `${n} to ${to}`)
  return bits.length ? `Send order (${bits.join(', ')})` : 'Send order'
}

/** The one thing to do next on a card in My orders: 'send' | 'deliver' | 'serve' | 'add'. */
export function nextForTaker(o) {
  const states = o.lines.map((l) => l.status)
  if (states.includes('new')) return 'send'
  if (o.outlet === 'room_service' && states.length && states.every((s) => s === 'ready' || s === 'served')) return 'deliver'
  if (states.includes('ready')) return 'serve'
  return 'add'
}

export const tableOrRoom = (o) => (o.room_number ? `Room ${o.room_number}` : o.table_name ? `Table ${o.table_name}` : 'Counter')

const KEY = 'opsra.salesPoint'
export const rememberedPoint = (pid) => { try { return window.localStorage.getItem(`${KEY}.${pid}`) || '' } catch { return '' } }
export const rememberPoint = (pid, id) => { try { window.localStorage.setItem(`${KEY}.${pid}`, id) } catch { /* private window: not remembered */ } }
