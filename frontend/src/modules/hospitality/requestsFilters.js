/** ROOM-REQ-1 - the "kind of request" filter shared by the Requests board and the All requests log. */
import { TRANSPORT } from './requestsLogic'

export const TYPE_FILTERS = [['all', 'All'], ['laundry', 'Laundry'], ['car_wash', 'Car wash'], ['transport', 'Rides'], ['housekeeping', 'Housekeeping'], ['other', 'Other']]
const group = (r) => (TRANSPORT.includes(r.type) ? 'transport' : r.type)
export const matchesType = (r, k) => k === 'all' || group(r) === k
