import { describe, expect, it } from 'vitest'
import { centsOff, resampleBy, retuneShift, tunerReading } from './tuner'

const RATE = 48000
const tone = (hz: number, n = 2048, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / RATE))

describe('TUNE\'s AUTO', () => {
  it('reads the note a tone holds, to a few cents', () => {
    for (const [hz, midi] of [[440, 69], [261.63, 60], [110, 45], [1046.5, 84]] as const) {
      const r = tunerReading(tone(hz), RATE)
      expect(r).not.toBeNull()
      expect(Math.abs(centsOff(r!.midi, midi))).toBeLessThan(5)
    }
    // 30 cents sharp of A4
    const sharp = tunerReading(tone(440 * 2 ** (30 / 1200)), RATE)!
    expect(centsOff(sharp.midi, 69)).toBeGreaterThan(25)
    expect(centsOff(sharp.midi, 69)).toBeLessThan(35)
  })

  it('reads nothing from silence or noise', () => {
    expect(tunerReading(new Float32Array(2048), RATE)).toBeNull()
    let seed = 1
    const noise = Float32Array.from({ length: 2048 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6)
    expect(tunerReading(noise, RATE)).toBeNull()
  })

  it('AUTO\'s shift: NEAREST to the closest semitone; a note chosen, to its nearest octave', () => {
    expect(retuneShift(60.37, null)).toBeCloseTo(-0.37)
    expect(retuneShift(59.8, null)).toBeCloseTo(0.2)
    // E4 chosen, a clip at C4: up 4
    expect(retuneShift(60, 64)).toBeCloseTo(4)
    // E4 chosen, a clip at A3 (57): to E4 is +7, E3 is -5: the nearer, -5
    expect(retuneShift(57, 64)).toBeCloseTo(-5)
    // an octave away lands on the same note class without moving an octave
    expect(retuneShift(76.2, 64)).toBeCloseTo(-0.2)
    for (let m = 30; m < 100; m += 0.73) expect(Math.abs(retuneShift(m, 64))).toBeLessThanOrEqual(6)
  })

  it('a clip resampled by the shift sounds the note asked for', () => {
    const src = tone(440 * 2 ** (37 / 1200), 9600) // A4 + 37 cents
    const [out] = resampleBy([src], retuneShift(69.37, null))
    const r = tunerReading(out.subarray(2000, 4048), RATE)!
    expect(Math.abs(centsOff(r.midi, 69))).toBeLessThan(4)
    // higher is shorter, by the ratio
    expect(out.length).toBeGreaterThan(9600)
    const [up] = resampleBy([tone(261.63, 9600)], 4) // C4 -> E4
    expect(Math.abs(centsOff(tunerReading(up.subarray(1000, 3048), RATE)!.midi, 64))).toBeLessThan(4)
    expect(up.length).toBeCloseTo(9600 / 2 ** (4 / 12), -1)
  })
})
