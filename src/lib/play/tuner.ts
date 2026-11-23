/**
 * The VCO's TUNER (TunerStrip.vue), as numbers: what note the VCO's live output holds (YIN over the last few dozen ms
 * of it), and AUTO: each clip a VCO's garden or wave prompt makes, retuned as it arrives -- its pitch (found as every
 * generated clip's is) moved onto the note chosen by resampling the audio, so every new take lands in tune.
 * (autoTuneStep, a live pull of PITCH and FINE, is kept for a tuner that follows as it plays.) Pure, so it's tested.
 *
 * The chooser spans the piano's 88 keys and an octave beyond each end: A-1 (MIDI 9) to C9 (MIDI 120). What can be
 * heard in a reading is narrower (~47 Hz to 4 kHz in 2048 samples at 48 kHz): outside it the reading is none.
 */
import { pitch } from '../ai/analysis'

/** the note chooser's ends: A-1 .. C9 (the 88 keys, A0..C8, and an octave past each) */
export const TUNER_LOW = 9
export const TUNER_HIGH = 120
/** how sure a reading must be (YIN's periodicity) to be drawn, or to move AUTO */
export const SURE = 0.85
/** quieter than this (rms) is silence: no reading */
const QUIET = 0.003

export interface TunerReading {
  /** fractional MIDI note */
  midi: number
  periodicity: number
}

/** What note `x` (the VCO's latest output, mono) holds, or null: too quiet, unpitched (noise, a dense cloud), or out of range. */
export function tunerReading(x: Float32Array, rate: number): TunerReading | null {
  let s = 0
  for (let i = 0; i < x.length; i++) s += x[i] * x[i]
  if (Math.sqrt(s / Math.max(1, x.length)) < QUIET) return null
  const p = pitch(x, rate, 0, x.length)
  if (!p.hz || p.periodicity < SURE) return null
  const midi = 69 + 12 * Math.log2(p.hz / 440)
  return midi >= TUNER_LOW - 0.5 && midi <= TUNER_HIGH + 0.5 ? { midi, periodicity: p.periodicity } : null
}

/** a reading's distance from the note, cents (+ sharp, − flat) */
export const centsOff = (midi: number, target: number) => (midi - target) * 100

/** within this many cents the readout shows it in tune */
export const IN_TUNE = 4
/** within this many cents AUTO leaves it */
export const AUTO_DEAD = 2
/** the most AUTO moves in one reading, cents (so a wrong reading -- an octave error -- can't throw it far) */
const MAX_STEP = 60
/** PITCH's range, semitones */
const PITCH_SPAN = 24

/**
 * AUTO's step: the VCO's PITCH (whole semitones) and FINE (cents) moved `gain` of the way from where the reading is
 * to the note. Unchanged inside AUTO_DEAD; never past PITCH's ±24.
 */
export function autoTuneStep(
  tuning: { pitch: number; fine: number },
  reading: number,
  target: number,
  gain = 0.4,
): { pitch: number; fine: number } {
  const off = centsOff(reading, target)
  if (Math.abs(off) <= AUTO_DEAD) return tuning
  const step = Math.max(-MAX_STEP, Math.min(MAX_STEP, -off * gain))
  const total = Math.max(-PITCH_SPAN, Math.min(PITCH_SPAN, tuning.pitch + tuning.fine / 100 + step / 100))
  let p = Math.round(total)
  let f = Math.round((total - p) * 100)
  // (FINE stays within ±50: the whole semitones are PITCH's)
  if (f > 50) (p += 1), (f -= 100)
  if (f < -50) (p -= 1), (f += 100)
  return { pitch: p, fine: f }
}

/**
 * AUTO's shift for a clip whose pitch is `midi` (fractional): semitones to move it. NEAREST (`target` null): onto the
 * closest semitone (±0.5 at most). A note chosen: onto that note's pitch class, at the nearest octave (±6 at most --
 * a clip is never dragged octaves away from where it was made).
 */
export function retuneShift(midi: number, target: number | null): number {
  if (target === null) return Math.round(midi) - midi
  let d = target - midi
  d -= 12 * Math.round(d / 12)
  return d
}

/**
 * A clip's channels played back `semitones` higher (lower when negative), as tape does: faster and shorter (slower and
 * longer). Cubic (Catmull-Rom) interpolation between the samples.
 */
export function resampleBy(channels: Float32Array[], semitones: number): Float32Array[] {
  const r = 2 ** (semitones / 12)
  if (Math.abs(r - 1) < 1e-6) return channels
  return channels.map((x) => {
    const n = x.length
    const m = Math.max(1, Math.floor((n - 1) / r) + 1)
    const out = new Float32Array(m)
    const at = (i: number) => x[i < 0 ? 0 : i >= n ? n - 1 : i]
    for (let j = 0; j < m; j++) {
      const t = j * r
      const i = Math.floor(t)
      const f = t - i
      const p0 = at(i - 1)
      const p1 = at(i)
      const p2 = at(i + 1)
      const p3 = at(i + 2)
      out[j] = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)))
    }
    return out
  })
}
