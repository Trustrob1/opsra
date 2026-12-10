/**
 * frontend/src/utils/sound.js
 * HOSP-9d - the chimes Opsra plays when something needs attention (a guest order, a call, a new kitchen ticket, any new notification).
 * Web Audio only, no audio files. The browser allows sound only after the person has tapped or clicked the page once, so unlockAudio()
 * runs on the first tap. Staff can switch sound off in the notifications drawer (stored on this device). Every failure is swallowed: sound is never critical.
 */
let ctx = null

export function unlockAudio() {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext
      if (Ctor) ctx = new Ctor()
    }
    if (ctx && ctx.state === 'suspended') ctx.resume()
  } catch { /* no sound available */ }
  return ctx
}

export const soundOn = () => { try { return localStorage.getItem('rs_sound') !== 'off' } catch { return true } }
export const setSoundOn = (on) => { try { localStorage.setItem('rs_sound', on ? 'on' : 'off') } catch { /* private mode */ } }

// [seconds after start, frequency in Hz] for each note
const TUNES = {
  chime: [[0, 880], [0.18, 660]],                                   // a new notification
  order: [[0, 660], [0.15, 880], [0.3, 1100]],                      // a guest order or request is waiting
  kitchen: [[0, 784], [0.22, 784], [0.44, 1046]],                   // a new kitchen or bar ticket
  call: [[0, 1200], [0.2, 1200], [0.4, 1200], [0.6, 1200]],         // a table or room is calling: sharper, repeated
}

export function playAlert(kind = 'chime') {
  try {
    if (!soundOn()) return
    const c = unlockAudio()
    if (!c || c.state !== 'running') return
    const now = c.currentTime
    ;(TUNES[kind] || TUNES.chime).forEach(([t, freq]) => {
      const osc = c.createOscillator()
      const gain = c.createGain()
      osc.connect(gain)
      gain.connect(c.destination)
      osc.type = kind === 'call' ? 'square' : 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0, now + t)
      gain.gain.linearRampToValueAtTime(kind === 'call' ? 0.12 : 0.28, now + t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, now + t + 0.16)
      osc.start(now + t)
      osc.stop(now + t + 0.18)
    })
  } catch { /* no sound available */ }
}
