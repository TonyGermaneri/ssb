import { expect, it } from 'vitest'
import { HOME, OrbitCamera, RAD } from './camera'
import { ERAS, eraOf } from './fleet'
import { Flight } from './flight'
import { FRAME } from './hullGL'
import { TURN } from './projections'
import { LEVEL, project, Rig } from './rig'

it('orbits horizontally, limits elevation and returns to the original POV', () => {
  const camera = new OrbitCamera()
  const rig = new Rig(eraOf('1980'))
  const home = rig.view.slice()
  camera.drag(800, 0, 800)
  rig.update(LEVEL, camera)
  expect(rig.view[0]).toBeCloseTo(-home[0])
  camera.drag(800, 0, 800)
  rig.update(LEVEL, camera)
  expect(rig.view).toEqual(home)
  expect(camera.backdrop[0]).toBeCloseTo(0)
  camera.drag(0, 6000, 800)
  expect(camera.elevation).toBeCloseTo(85*RAD)
  camera.drag(0, -6000, 800)
  expect(camera.elevation).toBeCloseTo(-85*RAD)
  camera.reset()
  expect(camera.azimuth).toBe(HOME.azimuth)
  expect(camera.elevation).toBe(HOME.elevation)
  expect(camera.backdrop).toEqual([0, 0])
})

it('keeps the same flight and automatic beam targets during and after camera drags', () => {
  const rig = new Rig(eraOf('1980'))
  const reference = new Rig(rig.model)
  const flight = new Flight()
  const unobserved = new Flight()
  const camera = new OrbitCamera()
  const signal = { level: .72, bass: .52, middle: .3, treble: .15, attack: .1 }
  const voices = [signal, signal, signal]
  for (let i = 0; i < 350; i++) {
    camera.drag(7, Math.cos(i/9) * 4, 720)
    flight.step(1/60, voices)
    unobserved.step(1/60, voices)
    rig.update(flight, camera)
    reference.update(unobserved)
    expect(rig.lockPoints).toEqual(reference.lockPoints)
  }
  expect(rig.view).not.toEqual(reference.view)
  expect(flight).toEqual(unobserved)
  camera.reset()
  rig.update(flight, camera)
  expect(rig.view).toEqual(reference.view)
  expect(rig.lamps).toEqual(reference.lamps)
  expect(rig.deck).toEqual(reference.deck)
})

it.each(ERAS)('keeps the $id mesh, jets and mist usable throughout the orbit', era => {
  const rig = new Rig(era)
  let minDet = Infinity, margin = Infinity
  for (let a = 0; a < 360; a += 10) for (const e of [-85, -45, 0, 10, 45, 85]) {
    for (const yaw of [-TURN, 0, TURN]) {
      rig.update({ yaw, pitch: .16, roll: -.12 }, { azimuth: a*RAD, elevation: e*RAD })
      const m = rig.deck
      minDet = Math.min(minDet, Math.abs(m[0]*m[4]-m[1]*m[3]))
      for (const p of era.outline) {
        const [x,y] = project(rig.view, rig.gate, p)
        margin = Math.min(margin, x-FRAME.x, y-FRAME.y, FRAME.x+FRAME.w-x, FRAME.y+FRAME.h-y)
      }
      if (!rig.axes.every(Number.isFinite) || !rig.weights.every(Number.isFinite)) throw new Error('Invalid camera data')
    }
  }
  expect(minDet).toBeGreaterThan(.32)
  expect(margin).toBeGreaterThan(0)
})
