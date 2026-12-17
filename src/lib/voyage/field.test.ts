import { describe, expect, it } from 'vitest'
import { HOME, OrbitCamera } from './camera'
import { Course, fitShip, SceneCamera } from './course'
import { BEAM_S, CATCH_R, Field, shipPose, type Port } from './field'
import { eraOf, UNIT } from './fleet'
import type { XYZ } from './projections'
import { LEVEL, Rig } from './rig'

const rock = (position: XYZ = [400, 0, 0], vco = 0) => ({
  vco, position, radius: 28, spin: 0, seed: .3,
  payload: { kind: 'sound' as const, soundId: 's1', label: 'S1' },
})
const port = (open = true): Port => ({ vco: 0, position: [0,0,0], open })
const run = (f: Field, ports: Port[], seconds: number) => {
  const caught = []
  for (let i = 0; i < Math.round(seconds * 60); i++) caught.push(...f.step(1/60, ports, [1,0,0]))
  return caught
}

describe('voyage field', () => {
  it('passes a closed port and leaves the field behind the stern', () => {
    const f = new Field()
    f.add(rock())
    expect(run(f, [port(false)], 8)).toHaveLength(0)
    expect(f.rocks[0].position[0]).toBeLessThan(0)
    run(f, [], 20)
    expect(f.rocks).toHaveLength(0)
  })

  it('locks on near its open port and catches it BEAM_S later, at the moving port', () => {
    const f = new Field()
    const r = f.add(rock())!
    const p = port()
    const reach = (400 - CATCH_R - r.radius) / 60
    expect(run(f, [p], reach - .1)).toHaveLength(0)
    expect(r.beam).toBe(-1)
    run(f, [p], .2)
    expect(r.beam).toBeGreaterThan(0)
    p.position = [10, 27, -36]
    expect(run(f, [p], BEAM_S)).toEqual([r])
    expect(r.position).toEqual(p.position)
    expect(f.rocks).toHaveLength(0)
  })

  it('only the nearest eligible rock answers its VCO, including separation in depth', () => {
    const f = new Field()
    f.add(rock([0, 0, 0], 1))
    f.add(rock([0, 155, 0]))
    f.add(rock([70, 0, 0]))
    const near = f.add(rock([31, 0, 0]))!
    run(f, [port()], .1)
    expect(f.rocks.filter(r => r.beam >= 0)).toEqual([near])
  })

  it('keeps the same lock, spiral and catch through an orbit and zoom', () => {
    const f = new Field(), other = new Field()
    const rig = new Rig(eraOf('1980')), camera = new OrbitCamera(), course = new Course()
    const [x,y,z] = rig.lockPoints[0]
    for (const field of [f, other]) field.add(rock([x+190,y+47,z]))
    let count = 0
    for (let i = 0; i < 300; i++) {
      const p = { ...port(), position: rig.lockPoints[0] }
      camera.drag(9, 2, 650)
      camera.dolly(-3)
      rig.update(LEVEL, camera)
      course.advance(1/60, rig)
      const caught = f.step(1/60, [p], course.step)
      other.project(new SceneCamera(rig, shipPose(i/60,1.6), fitShip(1.6)*UNIT*camera.zoom, 1.6, course))
      const observed = other.step(1/60, [p], course.step)
      expect(observed.length).toBe(caught.length)
      expect(other.rocks[0]?.position).toEqual(f.rocks[0]?.position)
      count += caught.length
    }
    expect(count).toBe(1)
  })

  it('picks the front rock after a camera reversal, and locks a clicked rock only on an open port', () => {
    const f = new Field(), rig = new Rig(eraOf('1980'))
    const p = shipPose(0, 1.6), course = new Course()
    const a = f.add(rock([0,-200,0]))!
    const b = f.add(rock([0,200,0]))!
    for (const [azimuth, expected] of [[0,a],[Math.PI,b]] as const) {
      rig.update(LEVEL, { ...HOME, azimuth, elevation: 0 })
      const scene = new SceneCamera(rig, p, fitShip(1.6)*UNIT, 1.6, course)
      f.project(scene)
      expect(f.at(scene.gate[0], scene.gate[1])).toBe(expected)
    }
    expect(f.lock(b, [port(false)])).toBe(false)
    expect(f.lock(b, [port()])).toBe(true)
    expect(f.at(b.x, b.y)).toBe(a)
  })

  it('keeps the tracking motion small and smooth', () => {
    let prev = shipPose(0, 1.6)
    for (let t = .05; t < 200; t += .05) {
      const p = shipPose(t, 1.6)
      expect(Math.abs(p.y - .5)).toBeLessThan(.016)
      expect(Math.abs(p.y - prev.y)).toBeLessThan(.001)
      prev = p
    }
  })
})
