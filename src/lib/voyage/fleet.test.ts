import { describe, expect, it } from 'vitest'
import { ERAS } from './eras'
import { FLEET, filmEra, HEIGHT, plateOf, UNIT, WIDTH } from './fleet'
import { SHIP_BOX } from './ship'
import { VoyageSignal } from './signal'

describe.each(ERAS)('cinematic $label hull', (era) => {
  const film = filmEra(era)
  const model = FLEET[era.id]
  it('has a plate, emitters and beam coordinates in the same frame', () => {
    expect(plateOf(era.id)).toContain(era.id)
    expect(model.engines.length).toBeGreaterThan(0)
    expect(model.engines.length).toBeLessThanOrEqual(3)
    for (const [x, y, radius] of model.engines) {
      expect(x).toBeGreaterThan(0)
      expect(x).toBeLessThan(40)
      expect(radius).toBeGreaterThan(0)
      expect(y).toBeGreaterThan(radius)
      expect(y + radius).toBeLessThan(HEIGHT)
    }
    for (const { vco, x, y } of film.ports) {
      const [bx, by] = model.sections[vco][0]
      expect(x / UNIT + WIDTH / 2).toBeCloseTo(bx)
      expect((y + 20) / UNIT + HEIGHT / 2).toBeCloseTo(by)
    }
  })
  it('keeps the same 27 controls playable without overlapping', () => {
    expect(film.parts.map((p) => p.id)).toEqual(era.parts.map((p) => p.id))
    const { x, y, w, h } = SHIP_BOX
    for (const p of film.parts) {
      const [l, t, r, b] = p.rect
      expect(l >= x && r <= x+w && t >= y && b <= y+h).toBe(true)
      expect(r - l).toBeGreaterThanOrEqual(90)
      expect(b - t).toBeGreaterThanOrEqual(56)
      for (const q of film.parts) {
        if (q === p) continue
        const [a, c, d, e] = q.rect
        expect(l < d && r > a && t < e && b > c, p.id + ' × ' + q.id).toBe(false)
      }
    }
  })
})

const tone = (frequency: number) => Float32Array.from({ length: 2048 }, (_, i) => 0.24 * Math.sin(i * 2 * Math.PI * frequency / 48000))

describe('VCO lighting', () => {
  it('separates low, mid and high energy and preserves the actual waveform', () => {
    for (const [hz, dominant] of [[94, 'bass'], [1125, 'middle'], [9000, 'treble']] as const) {
      const s = new VoyageSignal()
      s.update('one', 1, tone(hz), 0.05, 48000)
      expect(s[dominant]).toBeGreaterThan(0.6)
      for (const band of ['bass', 'middle', 'treble'] as const) {
        if (band !== dominant) expect(s[band]).toBeLessThan(0.1)
      }
      expect(s.wave.some((v) => v > 128)).toBe(true)
    }
  })
  it('holds duplicate plugin reports without retriggering and releases on silence', () => {
    const s = new VoyageSignal()
    const audio = tone(94)
    s.update('one', 3, audio, 1/60, 48000)
    expect(s.attack).toBe(1)
    for (let i = 0; i < 60; i++) s.update('one', 3, audio, 1/60, 48000)
    expect(s.level).toBeGreaterThan(0.6)
    expect(s.attack).toBeLessThan(0.01)
    for (let i = 0; i < 60; i++) s.update('one', 0, audio, 1/60, 48000)
    expect(s.level).toBeLessThan(0.01)
    expect(s.bass).toBeLessThan(0.01)
    expect(s.wave.every((v) => v === 128)).toBe(true)
  })
  it('does not transfer energy between layers, even with matching sequence numbers', () => {
    const s = new VoyageSignal()
    s.update('one', 1, tone(94), 0.05, 48000)
    s.update('two', 1, tone(9000), 0.05, 48000)
    expect(s.bass).toBeLessThan(.1)
    expect(s.treble).toBeGreaterThan(.6)
    s.update('', 0, tone(94), 0.05, 48000)
    expect(s.level + s.attack + s.treble).toBe(0)
  })
})
