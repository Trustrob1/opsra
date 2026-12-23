// ROOMS-FIX-1: plain logic for the Rooms screen (no React), so it can be tested with node.

/**
 * Splits room types into the ones shown as a block of rooms and the ones shown under "Individual rooms".
 * Only a type that was made for one room (named like the room, which is what "Edit price and photos" on a room does)
 * is an individual room. A type the owner made, like Deluxe, always stays a type, even while it has just one room.
 */
export function splitRoomTypes(types, units) {
  const roomsOf = (id) => units.filter((u) => u.unit_type_id === id)
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
  const own = (t) => { const r = roomsOf(t.id); return r.length === 1 && same(r[0].number, t.name) }
  return { single: types.filter(own), shared: types.filter((t) => !own(t)) }
}

// ───────────── ROOMS-ADD-1: names, numbers and ranges in one list; numbering by floor ─────────────

export const MAX_ROOMS = 500
export const MAX_NAME = 40
const lc = (v) => String(v || '').trim().toLowerCase()
const pre = (v) => String(v || '').replace(/^\s+/, '').replace(/\s+/g, ' ')      // a prefix keeps its space: "Room " + 5 = "Room 5"
const clean = (v) => String(v || '').trim().replace(/\s+/g, ' ')

/** "101-110", "R1-R5", "A01 to A12" -> ['101', ...] ; "101A-101D" or "101A-D" -> ['101A', ...]. null when the text is not a range. */
export function expandRange(text) {
  const t = clean(text)
  let m = /^(\D*?)(\d+)\s*(?:-|–| to )\s*(?:\1)?(\d+)$/i.exec(t)
  if (m) {
    const [, pre, a, b] = m
    const from = Number(a); const to = Number(b)
    if (to < from || to - from + 1 > MAX_ROOMS) return null
    const width = a.length > 1 && a.startsWith('0') ? a.length : 0
    return Array.from({ length: to - from + 1 }, (_, i) => `${pre}${width ? String(from + i).padStart(width, '0') : from + i}`)
  }
  m = /^(.*\d)([A-Za-z])\s*(?:-|–| to )\s*(?:\1)?([A-Za-z])$/i.exec(t)
  if (m) {
    const [, stem, a, b] = m
    const from = a.toUpperCase().charCodeAt(0); const to = b.toUpperCase().charCodeAt(0)
    if (to < from || a !== a.toUpperCase() !== (b !== b.toUpperCase())) return null
    const upper = a === a.toUpperCase()
    return Array.from({ length: to - from + 1 }, (_, i) => `${stem}${upper ? String.fromCharCode(from + i) : String.fromCharCode(from + i).toLowerCase()}`)
  }
  return null
}

/**
 * Text typed by the owner -> entries [{ name, floor, typeId, typeName, error }].
 * One entry per line, or several separated by commas or semicolons. An entry is a name ("JFK"), a number ("101") or a range ("101-110").
 * "Name | Floor | Type" gives that room its own floor and type; anything left out uses the choices at the top.
 */
export function parseRoomList(text, { types = [], typeId = '', floor = '' } = {}) {
  const out = []
  const byName = new Map(types.map((t) => [lc(t.name), t]))
  const base = types.find((t) => t.id === typeId)
  String(text || '').split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return
    const parts = line.includes('|') ? [line] : line.split(/[,;]/)
    parts.forEach((raw) => {
      if (!raw.trim()) return
      const [first, fl, ty] = raw.split('|').map(clean)
      if (!first) return
      let tp = base
      let error = ''
      if (ty) {
        tp = byName.get(lc(ty))
        if (!tp) error = `There is no room type called “${ty}”.`
      }
      const names = expandRange(first) || [first]
      names.forEach((name) => out.push({ name, floor: fl || floor || '', typeId: tp?.id || '', typeName: tp?.name || '', error }))
    })
  })
  return out
}

/** A run: prefix + start .. start+count-1, on the chosen type and floor. */
export function numberRun({ prefix = '', start = 1, count = 0 }, { types = [], typeId = '', floor = '' } = {}) {
  const tp = types.find((t) => t.id === typeId)
  const n = Math.max(0, Math.min(Number(count) || 0, MAX_ROOMS))
  return Array.from({ length: n }, (_, i) => ({ name: `${pre(prefix)}${(Number(start) || 0) + i}`, floor: floor || '', typeId: tp?.id || '', typeName: tp?.name || '', error: '' }))
}

/** floors x per floor, numbered 101..1NN, 201.. : floor number k uses floorNames[k - first] as its floor when there is one. */
export function byFloor({ floors = 1, perFloor = 1, first = 1, prefix = '', pad = 2 }, floorNames = [], { types = [], typeId = '' } = {}) {
  const tp = types.find((t) => t.id === typeId)
  const nf = Math.max(0, Math.min(Number(floors) || 0, 99))
  const per = Math.max(0, Math.min(Number(perFloor) || 0, 99))
  const f0 = Number(first) || 0
  const out = []
  for (let k = 0; k < nf; k += 1) {
    for (let r = 1; r <= per; r += 1) {
      out.push({ name: `${pre(prefix)}${f0 + k === 0 ? '' : f0 + k}${String(r).padStart(Math.max(1, Number(pad) || 2), '0')}`, floor: floorNames[k] || '', typeId: tp?.id || '', typeName: tp?.name || '', error: '' })
    }
  }
  return out.slice(0, MAX_ROOMS)
}

/** Checks entries against each other and against the rooms already in the property. Adds `error` (stops the save) or `skip` (left out, not an error). */
export function checkRooms(entries, existing = []) {
  const have = new Set(existing.map(lc))
  const seen = new Set()
  return entries.map((e) => {
    const name = clean(e.name)
    let { error } = e
    let skip = ''
    if (!error && !name) error = 'A room needs a name.'
    else if (!error && name.length > MAX_NAME) error = `“${name.slice(0, 12)}…” is longer than ${MAX_NAME} characters.`
    else if (!error && !e.typeId) error = 'Choose a room type.'
    else if (!error && floorTooLong(e.floor)) error = 'A floor name can be up to 20 characters.'
    if (!error) {
      if (have.has(lc(name))) skip = 'You already have a room with this name. It is left out.'
      else if (seen.has(lc(name))) skip = 'Listed twice. The second one is left out.'
    }
    if (!error) seen.add(lc(name))
    return { ...e, name, error, skip }
  })
}
const floorTooLong = (f) => clean(f).length > 20

/** The rooms to create, grouped by type and floor (the server adds rooms of one type and floor per request). */
export function groupRooms(checked) {
  const map = new Map()
  checked.filter((e) => !e.error && !e.skip).forEach((e) => {
    const k = `${e.typeId}|${clean(e.floor)}`
    if (!map.has(k)) map.set(k, { typeId: e.typeId, floor: clean(e.floor) || null, names: [] })
    map.get(k).names.push(e.name)
  })
  return [...map.values()]
}

/**
 * The rooms the first set-up will make, per room type: [[{ floor, names }]]. Numbers carry on from one type to the next,
 * so two types on the same floor never both start at 101. The server (plan_setup_rooms) does the same and decides.
 */
export function planSetupRooms(types, floors = []) {
  const onLevel = {}
  const running = {}
  return types.map((t) => {
    const prefix = String(t.prefix || '').trim()
    const key = prefix.toLowerCase()
    const groups = []
    if (t.numbering === 'floor') {
      const nf = Math.max(0, Math.min(Number(t.floors) || 0, 99))
      const per = Math.max(0, Math.min(Number(t.per_floor) || 0, 99))
      const first = Math.max(0, Math.min(Number(t.first_floor) || 0, Math.max(0, floors.length - 1)))
      for (let i = first; per && i < first + nf; i += 1) {
        const done = onLevel[`${key}|${i}`] || 0
        onLevel[`${key}|${i}`] = done + per
        groups.push({ floor: floors[i] || '', names: Array.from({ length: per }, (_, n) => `${prefix}${(i + 1) * 100 + done + n + 1}`) })
      }
    } else {
      const count = Math.max(0, Math.min(Number(t.count) || 0, 500))
      if (count) {
        const start = Math.max(Number(t.start ?? 1) || 0, (running[key] ?? -1) + 1)
        running[key] = start + count - 1
        groups.push({ floor: floors.includes(t.floor) ? t.floor : '', names: Array.from({ length: count }, (_, n) => `${prefix}${start + n}`) })
      }
    }
    return groups
  })
}
