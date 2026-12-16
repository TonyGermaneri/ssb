/** KT-86 NIGHT SHIFT. Three hardwired consoles under a single pressure window. */
import Back1980 from '../../../../components/cockpit/eras/Back1980.vue'
import Front1980 from '../../../../components/cockpit/eras/Front1980.vue'
import type { CockpitDesign, ControlSpec } from '../design'

/** each console's left edge (510 wide) */
export const X80 = (vco: number) => 14 + vco * 530

function consoleOf(vco: number): ControlSpec[] {
  const x0 = X80(vco)
  const faders = (['length', 'size', 'spray', 'detune'] as const).map((param, k) => ({ vco, param, kind: 'slider' as const, x: x0 + 28 + k * 56, y: 666, size: 92 }))
  const knobs = (['tilt', 'mids', 'depth', 'filter', 'reverb', 'feedback'] as const).map((param, k) => ({
    vco,
    param,
    kind: 'knob' as const,
    x: x0 + 258 + (k % 3) * 66,
    y: k < 3 ? 624 : 704,
    size: 16,
  }))
  return [
    // the LED counters beside the CRT
    { vco, param: 'steps', kind: 'counter', x: x0 + 262, y: 494, size: 1 },
    { vco, param: 'hits', kind: 'counter', x: x0 + 340, y: 494, size: 1 },
    // the scrub fader under the CRT (its label printed on the panel)
    { vco, param: 'pos', kind: 'slider', x: x0 + 102, y: 582, size: 132, angle: 90, label: false },
    ...faders,
    ...knobs,
    // the throttle, the flight stick
    { vco, param: 'vol', kind: 'lever', x: x0 + 478, y: 648, size: 150 },
    { vco, param: 'pitchX', kind: 'stick', x: x0 + 412, y: 812, size: 38 },
    // the kick panel's patch bay
    { vco, param: 'rate', kind: 'cable', lead: 'left', x: x0 + 192, y: 788, size: 240, variant: 'frayed' },
    { vco, param: 'time', kind: 'cable', lead: 'left', x: x0 + 166, y: 852, size: 192 },
  ]
}

export const C1980: CockpitDesign = {
  era: '1980',
  title: 'KT-86 NIGHT SHIFT · FLIGHT DECK',
  skin: {
    font: "'Courier New', monospace",
    label: '#eee6d2',
    plate: 'dymo',
    plateColor: '#292a27',
    cablePlate: '#161e23',
    knob: 'rubber',
    lever: 'carbon',
    screen: 'crtGreen',
    metal: ['#060a0d', '#333e42', '#98a8aa'],
    counter: 'led',
    vco: ['#ffb359', '#62e6c6', '#80caff'],
    glow: '#feb96a',
    ink: '#000000',
    stroke: 1,
  },
  controls: [0, 1, 2].flatMap(consoleOf),
  screens: [
    ...[0, 1, 2].map((vco) => ({ vco, x: X80(vco) + 20, y: 456, w: 188, h: 98, r: 12, show: 'clip' as const })),
    ...[0, 1, 2].map((vco) => ({ vco, x: X80(vco) + 241, y: 560, w: 172, h: 18, r: 2, show: 'spectrum' as const })),
  ],
  gauges: [0, 1, 2].map((vco) => ({ vco, x: X80(vco) + 416, y: 494, r: 27, show: 'level' as const })),
  intakes: [0, 1, 2].map((vco) => ({ vco, x: X80(vco) + 478, y: 850 })),
  glass: 'M 379 68 H 1207 Q 1244 68 1257 89 L 1427 361 Q 1440 394 1395 397 H 202 Q 156 395 167 361 L 339 89 Q 352 68 379 68 Z',
  vp: { x: 800, y: 236 },
  sun: { x: 1296, y: 162 },
  atmosphere: { dust: 0.48, shafts: 0.52, grain: 0.14, scanlines: 0.08, emf: 0.1, vignette: 0.87, glass: 0.65, bloom: 0.72, tint: [0.59, 0.76, 0.83], depth: 1.4, trip: 0 },
  back: Back1980,
  front: Front1980,
}
