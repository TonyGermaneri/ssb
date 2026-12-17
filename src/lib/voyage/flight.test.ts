import { expect, it } from 'vitest'
import { Flight } from './flight'
import { eraOf } from './fleet'
import { Rig } from './rig'

const deg = Math.PI / 180
const rest = { level: 0, bass: 0, middle: 0, treble: 0, attack: 0 }
const tone = { ...rest, level: .75, middle: .8 }
const sustain = (voices: typeof rest[], seconds: number, fps = 60) => {
  const f = new Flight()
  for (let i = 0; i < seconds * fps; i++) f.step(1/fps, voices)
  return f
}

it('steers in opposite directions for bow and stern, and pitches with tonal balance', () => {
  const bow = sustain([tone, rest, rest], .8)
  const stern = sustain([rest, rest, tone], .8)
  expect(bow.yaw).toBeGreaterThan(deg)
  expect(stern.yaw).toBeLessThan(-.7 * deg)
  expect(bow.roll).toBeLessThan(0)
  expect(stern.roll).toBeGreaterThan(0)
  const bass = sustain([rest, { ...rest, bass: .8 }, rest], 1.5)
  const high = sustain([rest, { ...rest, treble: .8 }, rest], 1.5)
  expect(bass.pitch - high.pitch).toBeGreaterThan(1.5 * deg)
})

it('carries a steady drone through both headings and banks without snapping on transients', () => {
  const f = new Flight()
  let low = 0, high = 0, bank = 0, yawRate = 0, pitchRate = 0
  for (let i = 0; i < 1200; i++) {
    const { yaw, pitch } = f
    f.step(1/60, [tone, { ...tone, attack: i % 30 === 0 ? 1 : 0 }, tone])
    yawRate = Math.max(yawRate, Math.abs(f.yaw - yaw)*60)
    pitchRate = Math.max(pitchRate, Math.abs(f.pitch - pitch)*60)
    expect(Math.abs(f.yaw)).toBeLessThan(8 * deg)
    expect(Math.abs(f.pitch)).toBeLessThan(4 * deg)
    low = Math.min(low, f.yaw)
    high = Math.max(high, f.yaw)
    bank = Math.max(bank, Math.abs(f.roll))
  }
  expect(low).toBeLessThan(-5 * deg)
  expect(high).toBeGreaterThan(5 * deg)
  expect(bank).toBeGreaterThan(deg)
  expect(bank).toBeLessThan(3 * deg)
  expect(yawRate).toBeLessThan(4 * deg)
  expect(pitchRate).toBeLessThan(2 * deg)
})

it('preserves the attitude on hold and produces comparable motion at different refresh rates', () => {
  const voices = [tone, tone, rest]
  const slow = sustain(voices, 4, 30)
  const fast = sustain(voices, 4, 120)
  const yaw = slow.yaw
  const rise = slow.rise
  slow.step(0, [rest, rest, tone])
  expect(slow.yaw).toBe(yaw)
  expect(slow.rise).toBe(rise)
  expect(Math.abs(slow.yaw - fast.yaw)).toBeLessThan(.005)
  expect(Math.abs(slow.pitch - fast.pitch)).toBeLessThan(.005)
  expect(Math.abs(slow.roll - fast.roll)).toBeLessThan(.005)
})

it('matches the Night Shift Blender camera and separates the two drive banks in perspective', () => {
  const rig = new Rig(eraOf('1980'))
  expect(rig.lamps[0]).toBeCloseTo(556.52, 1)
  expect(rig.lamps[1]).toBeCloseTo(54.53, 1)
  expect(rig.jets[0]).toBeCloseTo(61.87, 1)
  expect(rig.jets[1]).toBeCloseTo(243.85, 1)
  const separation = rig.jets[8] - rig.jets[0]
  rig.update({ yaw: .28, pitch: .1, roll: 0 })
  expect(rig.jets[8] - rig.jets[0]).toBeGreaterThan(separation + 20)
  expect(rig.deck[1]).toBeLessThan(-.08)
})
