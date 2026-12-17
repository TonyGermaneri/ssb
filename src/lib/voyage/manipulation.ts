import type { SoundSettings } from '../../types'
import type { Point } from '../play/pads'
import type { ShipPose } from './field'
import { HEIGHT, WIDTH } from './fleet'
import type { PartKind } from './ship'

/** Undo the final screen-space bob, bank and magnification before picking. */
export function filmPoint(p: Point, pose: ShipPose, height: number, scale: number): Point {
  const x = (p.x - pose.x * height) / scale
  const y = (p.y - pose.y * height) / scale
  const c = Math.cos(pose.tilt), s = Math.sin(pose.tilt)
  return { x: WIDTH/2 + c*x + s*y, y: HEIGHT/2 - s*x + c*y }
}

export function gestureFor(button: number, shift: boolean, part: boolean, touch: boolean) {
  if (button === 2 || button === 1) return shift ? 'zoom' : 'orbit'
  if (button !== 0) return null
  if (part) return shift ? 'settings' : 'play'
  return touch ? 'orbit' : 'sky'
}

const clamp = (v: number) => Math.max(0, Math.min(1, v))

/** Relative travel keeps a pickup jump-free, even on a narrow pipe. Clamp
 * each increment so reversing direction at either stop responds immediately. */
export function dragPoint(at: Point, dx: number, dy: number, height: number): Point {
  const span = Math.max(120, Math.min(height * .26, 240))
  return { x: clamp(at.x + dx/span), y: clamp(at.y - dy/span) }
}

const pct = (v: number) => Math.round(v*100) + '%'
const ms = (seconds: number) => Math.round(seconds * 1000) + ' ms'

/** Read back actual settings, including tempo divisions and snapped pitches. */
export function readout(kind: PartKind, s: SoundSettings, ring: { n: number; k: number } | null) {
  switch (kind) {
    case 'perform': return [s.wtSize ? 'wave ' + (s.wt + 1 + s.wtBlend).toFixed(2) : 'position ' + pct(s.grainPos), 'volume ' + pct(s.volume)]
    case 'grain': return ['length ' + pct(s.grainLength ?? 1), s.grainSync && s.grainBeats > 0
      ? 'size ' + Number(s.grainBeats.toFixed(3)) + ' beats' : 'size ' + ms(1/s.grainFreq)]
    case 'pitch': return ['pitch ' + s.pitch + ' st', 'fine ' + s.fine + ' ct' + (s.ringMix ? ' · ring ' + pct(s.ringMix) : '')]
    case 'fx': return [s.filterType + ' ' + Math.round(s.cutoff) + ' Hz', 'reverb ' + pct(s.reverbMix)]
    case 'texture': return ['spray ' + Math.round(s.grainSpray) + ' ms', 'detune ' + s.grainDetune.toFixed(2) + ' st']
    case 'echo': return ['delay ' + ms(s.delayTime), 'feedback ' + pct(s.delayFeedback)]
    case 'tone': return ['tilt ' + (s.eqHigh-s.eqLow)/2 + ' dB', 'mids ' + s.eqMid + ' dB']
    case 'lfo': {
      const route = s.mod.routes.find(r => r.source === 'lfo2' && r.dest === 'grainPos')
      const lfo = s.mod.lfo2
      return ['sweep ' + pct(Math.abs(route?.amount ?? 0)), 'rate ' + (lfo.sync ? lfo.division : lfo.rate.toFixed(2) + ' Hz')]
    }
    case 'garden': return ring ? ['steps ' + ring.n, 'hits ' + ring.k] : ['steps', 'hits']
  }
}
