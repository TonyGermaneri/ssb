import type { Course, SceneCamera } from './course'
import type { XYZ } from './projections'
import { CAMERAS, DISTANCE } from './rig'

export const BEAM_S = 2.6
/** Distance from a port to the rock's surface, in Blender metres. */
export const CATCH_R = 78
export const MAX_ROCKS = 10
const RANGE = 1070
export type Payload = { kind: 'sound'; soundId: string; label: string } | { kind: 'pod'; label: string }

interface Body {
  vco: number
  position: XYZ
  radius: number
  spin: number
  seed: number
  payload: Payload
}

export interface Rock extends Body {
  id: number
  angle: number
  /** -1 drifting, 0..1 on its way in */
  beam: number
  anchor: XYZ
  size: number
  /** Latest projection for labels, light and pointer hits, in screen heights. */
  x: number
  y: number
  r: number
  depth: number
}

export interface Port {
  vco: number
  position: XYZ
  open: boolean
}

export interface ShipPose {
  x: number
  y: number
  tilt: number
}

/** A small residual tracking motion, with a slow, uneven swell. */
export function shipPose(t: number, aspect: number): ShipPose {
  const y = .5 + .011*Math.sin(t*.31) + .004*Math.sin(t*.83+1.3)
  const x = aspect*.535 + .005*Math.sin(t*.17)
  const tilt = -.009*Math.cos(t*.31) - .002*Math.cos(t*.83+1.3)
  return { x, y, tilt }
}

const ease = (e: number) => e * e * (3 - 2 * e)

export class Field {
  rocks: Rock[] = []
  private nextId = 1

  add(body: Body): Rock | null {
    if (this.rocks.length >= MAX_ROCKS) return null
    const rock: Rock = {
      ...body, id: this.nextId++, angle: 0, beam: -1, anchor: body.position, size: body.radius,
      x: 0, y: 0, r: 0, depth: 0,
    }
    this.rocks.push(rock)
    return rock
  }

  /** Place the incoming rock ahead of the bow along the current course.
   * Later turns can change the miss distance. Viewing angle never does. */
  spawn(port: Port, payload: Payload, course: Course) {
    const [x,y,z] = port.position
    const [vx,vy,vz] = course.velocity
    const time = (RANGE - x) / vx
    const side = (Math.random() - .5) * 240
    const height = Math.random()*180 - 55
    this.add({
      vco: port.vco, position: [RANGE, y + vy*time + side, z + vz*time + height],
      radius: payload.kind === 'pod' ? 28 : 20 + Math.random()*14,
      spin: (Math.random() - .5)*1.2, seed: Math.random(), payload,
    })
  }

  beaming(vco: number) {
    return this.rocks.some((r) => r.vco === vco && r.beam >= 0)
  }

  lock(rock: Rock, ports: Port[]): boolean {
    const p = ports.find((q) => q.vco === rock.vco)
    if (!p?.open || rock.beam >= 0 || this.beaming(rock.vco)) return false
    rock.beam = 0
    rock.anchor = [...rock.position]
    rock.size = rock.radius
    return true
  }

  /** Advance the ship past stationary objects. Only captured rocks leave
   * the flow. Their contracting helix stays in world space during an orbit. */
  step(dt: number, ports: Port[], travel: XYZ): Rock[] {
    const caught: Rock[] = []
    for (const r of this.rocks) {
      r.angle += r.spin * dt
      const p = r.position
      if (r.beam < 0) {
        for (let j = 0; j < 3; j++) p[j] -= travel[j]
        // Fade in and out at the ends of the field even when looking along
        // the course, where the horizon is inside the picture.
        r.radius = r.size * ease(Math.min(1, Math.max(0, (RANGE - Math.abs(p[0])) / 180)))
        continue
      }
      const target = ports.find(q => q.vco === r.vco)?.position ?? r.anchor
      r.beam = Math.min(1, r.beam + dt / BEAM_S)
      const e = ease(r.beam)
      const sign = r.seed > .5 ? 1 : -1
      const turn = e * Math.PI * 1.5 * sign
      const c = Math.cos(turn), s = Math.sin(turn)
      const m = CAMERAS[0]
      let x = 0, y = 0, z = 0
      for (let j = 0; j < 3; j++) {
        const d = (r.anchor[j] - target[j]) * (1 - e)
        x += d*m[j*3]
        y += d*m[j*3+1]
        z += d*m[j*3+2]
      }
      for (let j = 0; j < 3; j++)
        p[j] = target[j] + (c*x-s*y)*m[j*3] + (s*x+c*y)*m[j*3+1] + z*m[j*3+2]
      r.radius = r.size * (1 - .85*e)
      r.spin += dt * 6 * sign
      if (r.beam >= 1) caught.push(r)
    }
    for (const port of ports) {
      if (!port.open || this.beaming(port.vco)) continue
      let best: Rock | null = null
      let bestD = CATCH_R
      const [x,y,z] = port.position
      for (const r of this.rocks) {
        if (r.vco !== port.vco || r.beam >= 0) continue
        const p = r.position
        const d = Math.hypot(p[0]-x, p[1]-y, p[2]-z) - r.radius
        if (d < bestD) {
          best = r
          bestD = d
        }
      }
      if (best) this.lock(best, ports)
    }
    this.rocks = this.rocks.filter(r => r.beam < 1 && (r.beam >= 0 || r.position[0] > -RANGE))
    return caught
  }

  project(camera: SceneCamera) {
    for (const r of this.rocks) {
      const [x,y,z] = camera.project(r.position)
      r.x = x
      r.y = y
      r.depth = z
      r.r = r.radius * camera.gate[2] / (DISTANCE-z)
    }
  }

  at(x: number, y: number): Rock | null {
    let hit: Rock | null = null
    for (const r of this.rocks)
      if (r.beam < 0 && (!hit || r.depth > hit.depth) && Math.hypot(r.x-x, r.y-y) < r.r*1.25) hit = r
    return hit
  }
}
