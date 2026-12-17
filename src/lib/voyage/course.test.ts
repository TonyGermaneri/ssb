import { expect, it } from 'vitest'
import { OrbitCamera, RAD } from './camera'
import { Course, fitShip, SceneCamera } from './course'
import { ERAS, eraOf, UNIT } from './fleet'
import { shipPose } from './field'
import { LEVEL, Rig } from './rig'

const scale = fitShip(1.7)*UNIT
const pose = shipPose(0, 1.7)

it('turns the velocity gradually toward the bow with a frame-rate independent correction', () => {
  const rig = new Rig(eraOf('1980'))
  rig.update({ yaw: .12, pitch: .06, roll: .04 })
  const course = new Course()
  const speed = course.velocity[0]
  course.advance(.1, rig)
  expect(course.velocity[1]).toBeGreaterThan(0)
  expect(course.velocity[1]).toBeLessThan(speed*rig.world[1]*.2)
  expect(course.velocity[2]).toBeGreaterThan(0)
  course.advance(6.9, rig)
  const other = new Course()
  for (let i=0; i<420; i++) other.advance(1/60, rig)
  for (let i=0; i<3; i++) {
    expect(course.velocity[i]).toBeCloseTo(speed * rig.world[i], 3)
    expect(other.travel[i]).toBeCloseTo(course.travel[i], 6)
  }
})

it.each(ERAS)('projects the $id beam ports onto the hull and moves scenery aft from every angle', model => {
  const rig = new Rig(model), course = new Course()
  const attitude = { yaw: .12, pitch: -.06, roll: .03 }
  rig.update(attitude)
  course.advance(12, rig)
  course.advance(.5, rig)
  for (let angle=0; angle<360; angle+=15) for (const elevation of [-85,0,45]) {
    rig.update(attitude, { azimuth: angle*RAD, elevation: elevation*RAD })
    const camera = new SceneCamera(rig, pose, scale, 1.7, course)
    const m = camera.film
    for (let i=0; i<3; i++) {
      const [x,y,z] = camera.project(rig.lockPoints[i])
      const u = rig.lamps[9*i], v = rig.lamps[9*i+1]
      expect(x).toBeCloseTo((m[0]*u+m[3]*v+m[6]+1)*.85, 5)
      expect(y).toBeCloseTo((1-m[1]*u-m[4]*v-m[7])*.5, 5)
      expect(z).toBeCloseTo(rig.lamps[9*i+2], 3)
    }
    const [dx,dy,dz] = course.step
    const [x,y] = camera.project([-dx,-dy,-dz])
    const [bowX,bowY] = camera.project([rig.world[0]*300,rig.world[1]*300,rig.world[2]*300])
    const [cx,cy] = camera.gate
    expect((x-cx)*(bowX-cx)+(y-cy)*(bowY-cy)).toBeLessThan(0)
    expect(camera.sun.every(Number.isFinite)).toBe(true)
  }
})

it('reverses the pass on the far side and expands from the stern or contracts toward the bow', () => {
  const rig = new Rig(eraOf('1980'))
  const at = (azimuth: number) => {
    rig.update(LEVEL, { azimuth, elevation: 0 })
    const scene = new SceneCamera(rig, { ...pose, tilt: 0 }, scale, 1.7, new Course())
    const [x,y] = scene.project([100, 0, 140])
    const [u,v] = scene.project([-100, 0, 140])
    return [u-x, v-y]
  }
  expect(at(0)[0]).toBeLessThan(0)
  expect(at(Math.PI)[0]).toBeGreaterThan(0)
  expect(at(Math.PI/2)[1]).toBeLessThan(0)
  expect(at(-Math.PI/2)[1]).toBeGreaterThan(0)
})

it('zooms the scene about the same off-centre anchor and closes a full orbit', () => {
  const rig = new Rig(eraOf('1980')), pov = new OrbitCamera(), course = new Course()
  const frame = () => new SceneCamera(rig, { ...pose, x: pose.x+pov.offsetX, y: pose.y+pov.offsetY }, scale*pov.zoom, 1.7, course)
  const before = frame()
  const [x,y] = before.project([220,-120,90])
  pov.dolly(-320, x-pose.x, y-pose.y)
  const zoom = frame()
  expect(zoom.project([220,-120,90])[0]).toBeCloseTo(x,6)
  expect(zoom.project([220,-120,90])[1]).toBeCloseTo(y,6)
  expect(zoom.gate[2]/before.gate[2]).toBeCloseTo(pov.zoom)
  pov.reset()
  pov.drag(1600,0,800)
  rig.update(LEVEL, pov)
  expect(frame().view).toEqual(before.view)
  expect(frame().sun).toEqual(before.sun)
  expect(frame().eye).toEqual(before.eye)
})
