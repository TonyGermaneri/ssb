import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { defaultSettings } from '../../types'
import { HOME, OrbitCamera } from './camera'
import { eraOf, HEIGHT, WIDTH } from './fleet'
import { dragPoint, filmPoint, gestureFor, readout } from './manipulation'
import { HullPicker } from './picking'
import { LEVEL, project, Rig } from './rig'

const tug = eraOf('1980')
const picker = new HullPicker(Uint8Array.from(gunzipSync(
  readFileSync(new URL('../../assets/voyage/1980.bin', import.meta.url)),
)).buffer)

it('picks the numbered pressure vessels through zoom, bank, pitch and a reversed view', () => {
  const rig = new Rig(tug)
  const pose = { x: .75, y: .52, tilt: -.17 }
  for (const side of [-1, 1]) {
    rig.update({ yaw: .04, pitch: .12, roll: -.08 },
      { azimuth: side < 0 ? HOME.azimuth : Math.PI + .12, elevation: .13 })
    for (const [i, x] of [-76, 18, 112].entries()) {
      const [u, v] = project(rig.view, rig.gate, [x-14, side*78.6, 2])
      for (const scale of [.68, 1.7, 3.2]) {
        const dx = (u - WIDTH/2) * scale, dy = (v - HEIGHT/2) * scale
        const screen = {
          x: pose.x*720 + Math.cos(pose.tilt)*dx - Math.sin(pose.tilt)*dy,
          y: pose.y*720 + Math.sin(pose.tilt)*dx + Math.cos(pose.tilt)*dy,
        }
        const p = filmPoint(screen, pose, 720, scale)
        const part = tug.parts[picker.pick(rig, p.x, p.y) - 1]
        expect(part.name).toBe('Cargo 0' + (i+1))
        expect(part.vco).toBe(1)
        expect(part.kind).toBe(['pitch', 'perform', 'grain'][i])
        expect(part.travel).toBeGreaterThan(0)
      }
    }
  }
})

it('hits the near surface instead of a hidden container or a rectangular hull bound', () => {
  const rig = new Rig(tug)
  rig.update(LEVEL, { azimuth: -Math.PI/2, elevation: 0 })
  const [x, y] = project(rig.view, rig.gate, [-76, 0, 20])
  expect(tug.parts[picker.pick(rig, x, y)-1].name).toBe('Nose cone')
  expect(picker.pick(rig, 0, 0)).toBe(0)
  rig.update(LEVEL, { azimuth: 0, elevation: 0 })
  const [u, v] = project(rig.view, rig.gate, [-29, -90, 0])
  expect(tug.parts[picker.pick(rig, u, v)-1].name).toBe('Inner locks')
})

it('reserves right drags for the camera over parts, open space and rocks', () => {
  for (const hit of [false, true]) {
    expect(gestureFor(2, false, hit, false)).toBe('orbit')
    expect(gestureFor(2, true, hit, false)).toBe('zoom')
  }
  expect(gestureFor(0, false, true, false)).toBe('play')
  expect(gestureFor(0, true, true, false)).toBe('settings')
  expect(gestureFor(0, false, false, false)).toBe('sky')
  expect(gestureFor(0, false, false, true)).toBe('orbit')
})

it('takes up both axes from their current positions without a jump or a dead zone at the stops', () => {
  const p = { x: .38, y: .63 }
  expect(dragPoint(p, 0, 0, 800)).toEqual(p)
  expect(dragPoint(p, 52, -52, 800)).toEqual({ x: .63, y: .88 })
  const corner = dragPoint(p, -1000, -1000, 800)
  expect(corner).toEqual({ x: 0, y: 1 })
  expect(dragPoint(corner, 26, 26, 800)).toEqual({ x: .125, y: .875 })
})

it('reports the actual parameter values in the footer', () => {
  const s = { ...defaultSettings(), grainPos: .25, volume: .8, grainLength: .98, grainFreq: 20 }
  expect(readout('perform', s, null)).toEqual(['position 25%', 'volume 80%'])
  expect(readout('grain', s, null)).toEqual(['length 98%', 'size 50 ms'])
  expect(readout('garden', s, { n: 9, k: 5 })).toEqual(['steps 9', 'hits 5'])
})

it('keeps the zoom target in place, limits travel and restores the camera', () => {
  const camera = new OrbitCamera()
  camera.dolly(-140, .48, -.17)
  expect(camera.zoom).toBeGreaterThan(1)
  expect(.48*camera.zoom + camera.offsetX).toBeCloseTo(.48)
  expect(-.17*camera.zoom + camera.offsetY).toBeCloseTo(-.17)
  camera.dolly(-9000)
  expect(camera.zoom).toBe(2.5)
  camera.dolly(9000)
  expect(camera.zoom).toBe(.55)
  camera.dolly(-1000, .25, .25)
  camera.reset()
  expect(camera).toEqual(new OrbitCamera())
})
