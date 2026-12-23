import assert from 'node:assert/strict'
import { splitRoomTypes } from './roomLogic.js'

const types = [{ id: 't1', name: 'Deluxe' }, { id: 't2', name: '102A' }, { id: 't3', name: 'Super Deluxe' }, { id: 't4', name: 'Standard' }]
const units = [
  { id: 'u1', number: '102A', unit_type_id: 't1' },   // the only Deluxe room, named its own way
  { id: 'u2', number: '102A ', unit_type_id: 't2' },  // a room that got a type of its own
  { id: 'u3', number: '101A', unit_type_id: 't4' }, { id: 'u4', number: '101B', unit_type_id: 't4' },
]
const r = splitRoomTypes(types, units)
assert.deepEqual(r.single.map((t) => t.id), ['t2'])
assert.deepEqual(r.shared.map((t) => t.id), ['t1', 't3', 't4'])       // Deluxe stays, even with one room; an empty type stays too
assert.deepEqual(splitRoomTypes([], []), { single: [], shared: [] })
console.log('roomLogic: all passed')

// ROOMS-ADD-1
import { expandRange, parseRoomList, numberRun, byFloor, checkRooms, groupRooms } from './roomLogic.js'
assert.deepEqual(expandRange('101-103'), ['101', '102', '103'])
assert.deepEqual(expandRange('R1-R3'), ['R1', 'R2', 'R3'])
assert.deepEqual(expandRange('A01 to A03'), ['A01', 'A02', 'A03'])
assert.deepEqual(expandRange('101A-101C'), ['101A', '101B', '101C'])
assert.deepEqual(expandRange('101A-C'), ['101A', '101B', '101C'])
assert.equal(expandRange('JFK'), null)
assert.equal(expandRange('110-101'), null)
assert.equal(expandRange('Suite 1-A'), null)
const tps = [{ id: 'd', name: 'Deluxe' }, { id: 's', name: 'Standard' }]
const ctx = { types: tps, typeId: 'd', floor: 'Ground Floor' }
const p = parseRoomList('JFK\nEastwood, Clint\n101-102\nSky Suite | 2nd Floor | Standard\nOops | | Mars\n\n', ctx)
assert.deepEqual(p.map((e) => e.name), ['JFK', 'Eastwood', 'Clint', '101', '102', 'Sky Suite', 'Oops'])
assert.equal(p[0].typeId, 'd'); assert.equal(p[0].floor, 'Ground Floor')
assert.deepEqual([p[5].typeId, p[5].floor], ['s', '2nd Floor'])
assert.match(p[6].error, /no room type called/)
assert.equal(numberRun({ prefix: 'Room ', start: 5, count: 3 }, ctx).map((e) => e.name).join(','), 'Room 5,Room 6,Room 7')
const bf = byFloor({ floors: 2, perFloor: 3, first: 1 }, ['Ground Floor', '1st Floor'], ctx)
assert.deepEqual(bf.map((e) => e.name), ['101', '102', '103', '201', '202', '203'])
assert.deepEqual([bf[0].floor, bf[3].floor], ['Ground Floor', '1st Floor'])
assert.equal(byFloor({ floors: 1, perFloor: 2, first: 0, pad: 3 }, [], ctx)[1].name, '002')
const ck = checkRooms([...p.slice(0, 3), { name: 'jfk', typeId: 'd', floor: '' }, { name: 'X'.repeat(41), typeId: 'd' }, { name: 'Nope', typeId: '' }, { name: 'Old', typeId: 'd' }], ['old'])
assert.deepEqual(ck.map((e) => (e.error ? 'E' : e.skip ? 'S' : 'ok')), ['ok', 'ok', 'ok', 'S', 'E', 'E', 'S'])
const grp = groupRooms(checkRooms(parseRoomList('A\nB\nC | 2nd Floor | Standard', ctx), []))
assert.deepEqual(grp.map((g) => [g.typeId, g.floor, g.names.join('+')]), [['d', 'Ground Floor', 'A+B'], ['s', '2nd Floor', 'C']])
console.log('roomLogic add-rooms: all passed')

const { planSetupRooms } = await import('./roomLogic.js')
const made = planSetupRooms([{ numbering: 'floor', floors: 1, per_floor: 2 }, { numbering: 'floor', floors: 2, per_floor: 2 },
  { numbering: 'floor', floors: 1, per_floor: 1, first_floor: 1 }, { numbering: 'run', count: 2, start: 1, floor: '1st Floor' }, { numbering: 'run', count: 1, start: 1 }], ['Ground Floor', '1st Floor'])
assert.deepEqual(made.map((g) => g.map((x) => `${x.floor}:${x.names.join('+')}`).join(' ')),
  ['Ground Floor:101+102', 'Ground Floor:103+104 1st Floor:201+202', '1st Floor:203', '1st Floor:1+2', ':3'])
console.log('roomLogic set-up rooms: all passed')
