/**
 * pill-volley's sounds, synthesized with Web Audio (no files): a pop per touch (pitched by kind), a
 * smack for spikes, a thud on the sand, a swish into the net, a whistle per point. Failure-safe: no
 * Web Audio, or the browser not letting it start yet (no user gesture), and every call is a no-op.
 */

let context: AudioContext | undefined
let master: GainNode | undefined
let failed = false

function audio(): AudioContext | undefined {
  if (failed) return undefined
  try {
    if (!context) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) { failed = true; return undefined }
      context = new Ctor()
      master = context.createGain()
      master.gain.value = 0.45
      master.connect(context.destination)
    }
    if (context.state === 'suspended') void context.resume().catch(() => {})
    return context.state === 'running' ? context : undefined
  } catch {
    failed = true
    return undefined
  }
}

/** A short tone: `type` wave from `from` Hz sliding to `to`, `duration` s, peak `gain`. */
function tone(type: OscillatorType, from: number, to: number, duration: number, gain: number, delay = 0) {
  const ctx = audio()
  if (!ctx || !master) return
  const t = ctx.currentTime + delay
  const osc = ctx.createOscillator()
  const env = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + duration)
  env.gain.setValueAtTime(0.0001, t)
  env.gain.exponentialRampToValueAtTime(gain, t + 0.006)
  env.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  osc.connect(env).connect(master)
  osc.start(t)
  osc.stop(t + duration + 0.02)
}

/** A burst of filtered noise (sand, net, the smack's crack). */
function noise(duration: number, gain: number, filter: BiquadFilterType, frequency: number, q = 1) {
  const ctx = audio()
  if (!ctx || !master) return
  const t = ctx.currentTime
  const length = Math.max(1, Math.floor(ctx.sampleRate * duration))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const f = ctx.createBiquadFilter()
  f.type = filter
  f.frequency.value = frequency
  f.Q.value = q
  const env = ctx.createGain()
  env.gain.setValueAtTime(gain, t)
  env.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  source.connect(f).connect(env).connect(master)
  source.start(t)
}

export const sounds = {
  /** A pass, dig or ball sent over: a soft pop. */
  bump: () => { tone('sine', 300, 160, 0.12, 0.5); noise(0.04, 0.15, 'lowpass', 900) },
  set: () => { tone('triangle', 520, 380, 0.1, 0.35) },
  spike: () => { tone('square', 220, 70, 0.16, 0.3); noise(0.09, 0.5, 'bandpass', 1800, 0.8) },
  block: () => { tone('square', 170, 90, 0.14, 0.32); noise(0.06, 0.35, 'lowpass', 1200) },
  serve: () => { tone('sine', 360, 200, 0.12, 0.45); noise(0.05, 0.2, 'bandpass', 1400) },
  sand: (strength = 1) => { noise(0.14, 0.32 * strength, 'lowpass', 500); tone('sine', 110, 55, 0.12, 0.25 * strength) },
  net: () => { noise(0.22, 0.25, 'highpass', 2500); tone('sine', 140, 90, 0.18, 0.15) },
  whistle: () => { tone('sine', 2350, 2300, 0.18, 0.18); tone('sine', 2350, 2250, 0.32, 0.18, 0.21) },
  jump: () => { noise(0.06, 0.1, 'lowpass', 600) },
  cheer: () => {
    for (let i = 0; i < 3; i++) tone('triangle', 520 + i * 130, 560 + i * 130, 0.16, 0.12, i * 0.09)
  },
}
