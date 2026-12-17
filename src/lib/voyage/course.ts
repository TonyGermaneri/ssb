import { HEIGHT, UNIT, WIDTH } from './fleet'
import { SHIP_BOX } from './ship'
import type { ShipPose } from './field'
import type { Gate, XYZ } from './projections'
import { CAMERAS, DISTANCE, project, type Rig, transform } from './rig'

export const fitShip = (aspect: number) => Math.min(.77 * aspect / SHIP_BOX.w, .78 / SHIP_BOX.h)

const SPEED = 66 // metres per second
const RESPONSE = .68 // seconds for the velocity to follow the bow

/** The ship turns first, then the path bends onto its new course. Integrate
 * in world space so moving the camera never changes the distance travelled. */
export class Course {
  readonly travel: XYZ = [0, 0, 0]
  readonly velocity: XYZ = [SPEED, 0, 0]
  readonly step: XYZ = [0, 0, 0]

  advance(dt: number, rig: Rig) {
    const blend = -Math.expm1(-dt / RESPONSE)
    for (let i = 0; i < 3; i++) {
      const target = SPEED * rig.world[i] // ship's local +X
      const change = (target - this.velocity[i]) * blend
      this.step[i] = target * dt - RESPONSE * change
      this.travel[i] += this.step[i]
      this.velocity[i] += change
    }
  }
}

/** The same rotating film gate for the hull, the asteroid meshes, the
 * distant sky and the foreground mist. Screen units are viewport heights. */
export class SceneCamera {
  readonly view = new Float32Array(9)
  readonly film = new Float32Array(9)
  readonly gate: Gate
  readonly eye: XYZ
  readonly sun: [number, number]
  readonly key: XYZ
  readonly homeFocal: number

  constructor(rig: Rig, pose: ShipPose, scale: number, readonly aspect: number, course: Course) {
    const c = Math.cos(pose.tilt), s = Math.sin(pose.tilt)
    const m = this.view, v = rig.sight
    for (let i = 0; i < 9; i += 3) {
      m[i] = c*v[i] - s*v[i+1]
      m[i+1] = s*v[i] + c*v[i+1]
      m[i+2] = v[i+2]
    }
    const x = pose.x - scale*(c*WIDTH - s*HEIGHT)/2
    const y = pose.y - scale*(s*WIDTH + c*HEIGHT)/2
    this.film.set([2*c*scale/aspect, -2*s*scale, 0, -2*s*scale/aspect, -2*c*scale, 0, 2*x/aspect-1, 1-2*y, 1])
    const [u, w, f] = rig.gate
    this.gate = [x + scale*(c*u - s*w), y + scale*(s*u + c*w), scale*f]
    const p = course.travel
    this.eye = [p[0] + DISTANCE*m[2], p[1] + DISTANCE*m[5], p[2] + DISTANCE*m[8]]

    // A fixed light in the original sky. Send the flare offscreen when
    // looking away, while keeping the key light on the same facet of a rock.
    this.homeFocal = rig.model.views[0][2] * UNIT * fitShip(aspect)
    const home = CAMERAS[0]
    const axis = (i: number) => home[i]*.31*aspect - home[i+1]*.32 - home[i+2]*this.homeFocal
    const [a,b,d] = transform(m, [axis(0), axis(3), axis(6)])
    const k = this.gate[2] / Math.max(.05, -d)
    this.sun = d < 0 ? [this.gate[0] + a*k, this.gate[1] + b*k] : [-100, -100]
    // The broad side light in the Blender studio is well off the lens
    // axis, so the ridges remain legible when the sun is behind the ship.
    const key = (i: number) => home[i]*.68 - home[i+1]*.55 + home[i+2]*.27
    this.key = transform(m, [key(0), key(3), key(6)])
  }

  project(position: XYZ) {
    return project(this.view, this.gate, position)
  }
}
