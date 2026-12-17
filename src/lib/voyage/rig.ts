import { HEIGHT, WIDTH, type Miniature } from './fleet'
import type { Attitude } from './flight'
import { CAMERA, ORBIT_VIEWS, TURN, type Gate, type XYZ } from './projections'
import { HOME, RAD } from './camera'

export const DISTANCE = Math.hypot(...CAMERA)
export const EXPOSURES = ['', '-port', '-starboard', ...ORBIT_VIEWS.map(v => v.suffix)]

// Columns are the ship's X, Y and Z axes as seen by an upright camera,
// with screen Y down and positive depth towards the lens.
function camera(azimuth: number, elevation: number) {
  const c = Math.cos(azimuth), s = Math.sin(azimuth)
  const h = Math.cos(elevation), v = Math.sin(elevation)
  return new Float32Array([c, -s*v, -s*h, -s, -c*v, -c*h, 0, -h, v])
}

export const CAMERAS = [
  ...[0, -TURN, TURN].map(a => camera(HOME.azimuth + a, HOME.elevation)),
  ...ORBIT_VIEWS.map(v => camera(v.azimuth * RAD, v.elevation * RAD)),
]

/** V_camera × R_flight. Orbit moves the observer around the world Z axis
 * and above/below the equator. Pitch and bank stay local to the vessel. */
function orient(out: Float32Array, basis: Float32Array, { yaw, pitch, roll }: Attitude) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw)
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  const cr = Math.cos(roll), sr = Math.sin(roll)
  for (let i = 0; i < 3; i++) {
    const a = basis[i] * cy + basis[i+3] * sy
    const b = basis[i+3] * cy - basis[i] * sy
    const c = basis[i+6] * cp - a * sp
    out[i] = a * cp + basis[i+6] * sp
    out[i+3] = b * cr + c * sr
    out[i+6] = c * cr - b * sr
  }
}

export function project(m: Float32Array, gate: Gate, [x, y, z]: XYZ): XYZ {
  const depth = x * m[2] + y * m[5] + z * m[8]
  const k = gate[2] / (DISTANCE - depth)
  return [gate[0] + k * (x * m[0] + y * m[3] + z * m[6]),
          gate[1] + k * (x * m[1] + y * m[4] + z * m[7]), depth]
}

// Intersect a ray from the resting camera with the near side of the cloud envelope.
function onDeck(gate: Gate, u: number, v: number, side: number): XYZ {
  const [x,y,z] = CAMERA
  const base = CAMERAS[0]
  const dx = (u + WIDTH / 2 - gate[0]) / gate[2]
  const dy = (v + HEIGHT / 2 - gate[1]) / gate[2]
  const ray = (i: number) => base[i] * dx + base[i+1] * dy - base[i+2]
  const t = (side - y) / ray(3)
  return [x + ray(0) * t, side, z + ray(6) * t]
}

const IDENTITY = new Float32Array([1,0,0, 0,1,0, 0,0,1])

export function transform(m: Float32Array, [x, y, z]: XYZ): XYZ {
  return [m[0]*x + m[3]*y + m[6]*z, m[1]*x + m[4]*y + m[7]*z, m[2]*x + m[5]*y + m[8]*z]
}

export const LEVEL: Attitude = { yaw: 0, pitch: 0, roll: 0 }
const limit = (n: number) => Math.max(0, Math.min(1, n))

/** One projection for the rasterizer, beam targets, exhaust, picking and mist. */
export class Rig {
  readonly view = new Float32Array(9)
  readonly lamps = new Float32Array(27)
  // Ship to world, world to camera. World positions are relative to the ship in metres.
  readonly world = new Float32Array(9)
  sight = CAMERAS[0]
  readonly lockPoints: XYZ[] = []
  readonly jets = new Float32Array(16)
  readonly axes = new Float32Array(12)
  readonly deck = new Float32Array(9)
  readonly weights = new Float32Array(CAMERAS.length)
  readonly gate: Gate
  private readonly anchors: XYZ[]

  constructor(readonly model: Miniature) {
    this.gate = [...model.views[0]]
    const side = Math.max(-95, model.lamps.reduce((sum, group) => sum + group[1][1], 0) / 3)
    this.anchors = [[-240, 0], [240, 0], [0, -100], [0, 100]].map(([u, v]) => onDeck(this.gate, u, v, side))
    this.update(LEVEL)
  }

  // Preserve the original framing at home. Looking down the spine can put
  // the entire length of the ship on the short axis of the film gate.
  private frame(amount: number) {
    const [cx, cy, focal] = this.model.views[0]
    this.gate[0] = cx
    this.gate[1] = cy
    this.gate[2] = focal
    if (!amount) return
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
    for (const p of this.model.outline) {
      const [u, v] = project(this.view, this.gate, p)
      l = Math.min(l, u)
      t = Math.min(t, v)
      r = Math.max(r, u)
      b = Math.max(b, v)
    }
    const scale = Math.min(1, 665 / (r-l), 312 / (b-t))
    this.gate[0] += amount * (WIDTH/2 - cx - scale * ((l+r)/2 - cx))
    this.gate[1] += amount * (HEIGHT/2 - cy - scale * ((t+b)/2 - cy))
    this.gate[2] *= 1 + amount * (scale - 1)
  }

  update(attitude: Attitude, pov = HOME) {
    const m = this.view
    this.sight = camera(pov.azimuth, pov.elevation)
    orient(m, this.sight, attitude)
    orient(this.world, IDENTITY, attitude)
    for (const [i, group] of this.model.lamps.entries()) {
      this.lockPoints[i] = transform(this.world, group[0])
    }
    const offset = Math.hypot(Math.sin((pov.azimuth-HOME.azimuth)/2), Math.sin((pov.elevation-HOME.elevation)/2))
    const blend = limit(offset * 3)
    this.frame(blend * blend * (3 - 2*blend))

    // Weight baked views by actual line of sight in ship space. Skip
    // cameras looking at the opposite side, even across the 360° seam.
    let sum = 0
    for (let i = 0; i < CAMERAS.length; i++) {
      const c = CAMERAS[i]
      const dot = m[2]*c[2] + m[5]*c[5] + m[8]*c[8]
      this.weights[i] = limit(dot + .22) ** 2 / (1.012 - dot)
      sum += this.weights[i]
    }
    for (let i = 0; i < this.weights.length; i++) this.weights[i] /= sum

    const at = (point: XYZ) => project(m, this.gate, point)
    let i = 0
    for (const group of this.model.lamps) {
      for (const point of group) {
        this.lamps.set(at(point), i)
        i += 3
      }
    }
    this.model.jets.forEach(([x, y, z, radius], j) => {
      const [u, v, depth] = at([x, y, z])
      const [ax, ay] = at([x - 100, y, z])
      const k = this.gate[2] / (DISTANCE - depth)
      const length = Math.hypot(ax-u, ay-v)
      // A vector works even when the plume is vertical or seen head-on.
      const dx = length > .001 ? (ax-u)/length : -1
      const dy = length > .001 ? (ay-v)/length : 0
      this.jets.set([u, v, radius * k, depth], j * 4)
      this.axes.set([dx, dy, -m[2]], j * 3)
    })

    // Approximate the projected hull volume for the surrounding cloud wakes.
    // At grazing angles retain a minimum thickness for the mist.
    const [l, r, t, b] = this.anchors.map(at)
    const sign = Math.cos(pov.azimuth) < 0 ? -1 : 1
    const span = Math.max(.52, Math.abs(m[0]) * this.gate[2] / this.model.views[0][2])
    const slope = Math.max(-.38, Math.min(.38, m[1])) * span
    const mix = (a: number, b: number) => a + blend * (b-a)
    this.deck.set([
      mix((r[0]-l[0])/480, sign*span), mix((r[1]-l[1])/480, slope), 0,
      mix((b[0]-t[0])/200, -sign*slope), mix((b[1]-t[1])/200, .9), 0,
      mix((l[0]+r[0]+t[0]+b[0])/4 - WIDTH/2, 0), mix((l[1]+r[1]+t[1]+b[1])/4 - HEIGHT/2, 0), 1,
    ])
  }
}
