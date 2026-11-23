/**
 * TUNE's AUTO (ControlPanel), as numbers: each clip a VCO's garden or wave prompt makes is retuned as it arrives -- its
 * pitch (found as every generated clip's is) moved onto the VCO's ROOT note by resampling the audio, at the octave
 * nearest the clip -- so every new take is in tune and in the same key. And what note a stretch of audio holds (YIN),
 * which its tests check the retuning by. Pure, so it's tested.
 */
import { pitch } from '../ai/analysis'

/** how sure a reading must be (YIN's periodicity) to be drawn, or to move AUTO */
export const SURE = 0.85
/** quieter than this (rms) is silence: no reading */
const QUIET = 0.003

export interface TunerReading {
  /** fractional MIDI note */
  midi: number
  periodicity: number
}

/** What note `x` (mono) holds, or null: too quiet, or unpitched (noise, a dense cloud). */
export function tunerReading(x: Float32Array, rate: number): TunerReading | null {
  let s = 0
  for (let i = 0; i < x.length; i++) s += x[i] * x[i]
  if (Math.sqrt(s / Math.max(1, x.length)) < QUIET) return null
  const p = pitch(x, rate, 0, x.length)
  if (!p.hz || p.periodicity < SURE) return null
  const midi = 69 + 12 * Math.log2(p.hz / 440)
  return { midi, periodicity: p.periodicity }
}

/** a reading's distance from the note, cents (+ sharp, − flat) */
export const centsOff = (midi: number, target: number) => (midi - target) * 100

/**
 * AUTO's shift for a clip whose pitch is `midi` (fractional): semitones to move it. Onto `target`'s note (its pitch
 * class: the VCO's ROOT), at the octave nearest the clip (±6 at most -- a clip is never dragged octaves away from
 * where it was made). `target` null: onto the closest semitone (±0.5 at most).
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
