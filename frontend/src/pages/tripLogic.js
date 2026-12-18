/** ROOM-REQ-1 - the one button a driver sees for each stage of a trip. */
const STEPS = { sent: ['accept', 'Accept this trip', true], accepted: ['on_way', 'I am on my way', true], on_way: ['picked_up', 'I have picked up the guest', false], picked_up: ['done', 'Trip finished', false] }
export function nextTripStep(status) {
  const [next, label, canDecline] = STEPS[status || 'sent'] || STEPS.sent
  return { next, label, canDecline }
}
