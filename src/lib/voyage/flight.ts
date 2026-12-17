import type { VoyageSignal } from './signal'

export interface Attitude {
  yaw: number
  pitch: number
  roll: number
}

// Exact solution of a critically damped spring for a constant target over dt.
// Angle and angular speed stay continuous across note edges and changes in FPS.
class Axis {
  angle = 0
  speed = 0

  follow(target: number, rate: number, dt: number) {
    const offset = this.angle - target
    const drift = this.speed + rate * offset
    const decay = Math.exp(-rate * dt)
    this.angle = target + (offset + drift * dt) * decay
    this.speed = (this.speed - rate * drift * dt) * decay
  }
}

type Voice = Pick<VoyageSignal, 'level' | 'bass' | 'middle' | 'treble' | 'attack'>
const thrust = (v: Voice) => .55 * v.level + .45 * Math.max(v.bass, v.middle, v.treble)

// Keep the musical motion small relative to a deliberate camera orbit.
// The photographic exposures at ±20° still cover manual turns.
const YAW = 8 * Math.PI / 180
const PITCH = 4 * Math.PI / 180
const BANK = 3 * Math.PI / 180

/** A sustained chord carries the ship through a long turn. Shorter events
 * steer it within that arc without snapping the bow to a new heading. */
export class Flight implements Attitude {
  private turn = new Axis()
  private climb = new Axis()
  private bank = new Axis()
  private phase = 0
  private heave = 0
  get rise() { return this.heave }
  get yaw() { return this.turn.angle }
  get pitch() { return this.climb.angle }
  get roll() { return this.bank.angle }

  step(dt: number, [bow, mid, stern]: Voice[]) {
    if (dt <= 0) return
    const forward = thrust(bow)
    const aft = thrust(stern)
    const power = Math.sqrt(Math.max(forward, thrust(mid), aft))
    const bass = Math.max(bow.bass, mid.bass, stern.bass)
    const high = Math.max(bow.treble, mid.treble, stern.treble)
    const hit = Math.max(bow.attack, mid.attack, stern.attack)
    this.phase += dt * (.145 + .192 * power + .084 * mid.middle + .05 * hit)

    // Bow and stern exert opposite steering torques. Midships supplies thrust.
    const arc = Math.sin(this.phase) * (.14 + 1.3 * power)
    const steer = .72 * (forward - aft) + .29 * (bow.attack - stern.attack)
    this.turn.follow(YAW * Math.tanh(arc + steer), 1.32, dt)

    // Low end lifts the bow, high accents trim the nose back down. Bank into
    // a change of heading, then level the decks as the turn finishes.
    const swell = (.12 + .88 * power) * Math.sin(this.phase * 1.43 - .9)
    const lift = .54 * bass - .62 * high + .42 * mid.attack + .21 * (bow.attack - stern.attack)
    this.climb.follow(PITCH * Math.tanh(swell + lift), 1.56, dt)
    // +Y is port, so a left turn (+yaw) lowers that side (-roll).
    this.bank.follow(-BANK * Math.tanh(this.turn.speed * 12), 1.65, dt)
    // The bow leads the climb. The tracking camera catches up gradually.
    this.heave += (.20 * this.pitch - this.heave) * (1 - Math.exp(-dt / .9))
  }
}
