import { pal, SHIP_BOX, type Era, type Part, type PartKind } from './ship'

/** Coordinates on the photographic plates, normalized to a width of 700. */
export const WIDTH = 700
export const HEIGHT = WIDTH * 4 / 9
export const UNIT = SHIP_BOX.w / WIDTH
type Triple<T> = [T, T, T]
type Point = [number, number]
type Section = [
  // Top beacon / tractor port, main running lights, keel light.
  Point, Point, Point,
  // Left, top, right, bottom of the section's working surface.
  Part['rect'],
]
export interface Miniature {
  // Bow, midships, stern in VCO order.
  sections: Triple<Section>
  engines: [x: number, y: number, radius: number][]
  lights: Triple<string>
  planet: string
  blurb: string
}

export const FLEET: Record<string, Miniature> = {
  1950: {
    sections: [
      [[532, 126], [576, 182], [487, 222], [464, 126, 650, 224]],
      [[357, 9], [369, 157], [354, 253], [229, 81, 464, 253]],
      [[215, 104], [135, 183], [184, 232], [8, 114, 229, 226]],
    ],
    engines: [[11, 145, 15], [7, 178, 15], [10, 211, 15]],
    lights: ['#ff9467', '#65ffbf', '#ffbf65'], planet: '#f6b06e', blurb: 'a brass and nickel atomic saucer with a jade reactor',
  },
  1960: {
    sections: [
      [[545, 105], [555, 165], [530, 212], [488, 110, 641, 213]],
      [[376, 68], [376, 165], [376, 231], [253, 70, 488, 237]],
      [[185, 54], [145, 147], [118, 218], [8, 86, 253, 221]],
    ],
    engines: [[14, 131, 17], [8, 173, 16], [15, 208, 16]],
    lights: ['#ffba5b', '#48fff1', '#ff6f94'], planet: '#f286ad', blurb: 'op-art enamel and a single great iris of prismatic glass',
  },
  1970: {
    sections: [
      [[609, 89], [646, 145], [554, 185], [507, 100, 681, 210]],
      [[312, 85], [322, 128], [435, 189], [229, 103, 507, 214]],
      [[209, 71], [146, 125], [157, 220], [15, 96, 229, 224]],
    ],
    engines: [[19, 117, 20], [14, 161, 21], [18, 204, 20]],
    lights: ['#ffb047', '#d6f979', '#ff8154'], planet: '#e89755', blurb: 'an ore carrier with a lattice spine and twin cranes',
  },
  1980: {
    sections: [
      [[583, 84], [642, 153], [544, 255], [462, 119, 687, 247]],
      [[387, 101], [387, 136], [387, 251], [217, 121, 462, 255]],
      [[194, 8], [184, 178], [140, 239], [10, 95, 217, 250]],
    ],
    engines: [[16, 159, 29], [15, 223, 29]],
    lights: ['#ffb359', '#62e6c6', '#80caff'], planet: '#94bace', blurb: 'a deep-space trucker on the night shift, three freight pods in tow',
  },
  1990: {
    sections: [
      [[486, 116], [548, 152], [532, 184], [464, 121, 645, 207]],
      [[312, 120], [296, 167], [345, 212], [212, 118, 464, 221]],
      [[89, 91], [123, 170], [136, 213], [10, 109, 212, 228]],
    ],
    engines: [[11, 153, 19], [11, 206, 19]],
    lights: ['#6afefa', '#c384ff', '#c5ff58'], planet: '#ba8afa', blurb: 'violet glass, liquid chrome and twin hyperdrives',
  },
  2000: {
    sections: [
      [[552, 47], [547, 170], [584, 232], [483, 97, 671, 240]],
      [[380, 7], [391, 141], [389, 253], [300, 53, 483, 261]],
      [[159, 99], [200, 171], [155, 243], [10, 99, 300, 249]],
    ],
    engines: [[12, 118, 25], [10, 174, 26], [13, 231, 24]],
    lights: ['#67e7ff', '#b6ff68', '#ffad54'], planet: '#60cfde', blurb: 'a jelly bean of transparent polymer with a sunken observation lounge',
  },
  2010: {
    sections: [
      [[464, 118], [601, 160], [509, 207], [454, 120, 630, 207]],
      [[325, 46], [354, 161], [387, 208], [231, 97, 454, 220]],
      [[154, 117], [138, 190], [106, 219], [11, 115, 231, 222]],
    ],
    engines: [[12, 136, 16], [12, 170, 15], [14, 204, 16]],
    lights: ['#5af5cc', '#ffcd66', '#ff795f'], planet: '#79c5c7', blurb: 'a streamlined passenger liner in coral and sea green',
  },
  2020: {
    sections: [
      [[519, 129], [630, 172], [534, 197], [463, 129, 615, 209]],
      [[277, 52], [353, 121], [289, 194], [228, 90, 463, 218]],
      [[208, 95], [186, 123], [140, 180], [12, 109, 228, 216]],
    ],
    engines: [[10, 131, 16], [7, 167, 16], [15, 202, 16]],
    lights: ['#b998ff', '#66fdda', '#ff958b'], planet: '#82b2ef', blurb: 'a pearl and glass nomad with an iridescent canopy',
  },
  2030: {
    sections: [
      [[549, 99], [547, 151], [573, 182], [453, 112, 650, 209]],
      [[365, 99], [387, 158], [361, 213], [232, 104, 453, 223]],
      [[134, 73], [94, 163], [135, 218], [13, 97, 232, 225]],
    ],
    engines: [[13, 117, 21], [11, 162, 21], [14, 209, 21]],
    lights: ['#9bdbff', '#ffd176', '#ff8c55'], planet: '#669bf7', blurb: 'a stainless orbiter with a tiled belly and three vacuum engines',
  },
}

const layout: PartKind[][] = [['fx', 'echo', 'lfo'], ['pitch', 'perform', 'grain'], ['texture', 'garden', 'tone']]
export const SURFACE_HELP: Record<Exclude<PartKind, 'garden'>, string> = {
  perform: '←→ position in clip · ↑↓ volume',
  grain: '←→ grain length · ↑↓ grain size or tempo division with SYNC',
  lfo: '←→ sweep depth · ↑↓ tempo division',
  fx: '←→ low-pass through open to high-pass · ↑↓ reverb',
  pitch: '←→ coarse pitch · ↑↓ fine pitch · far right for ring modulation',
  texture: '←→ spray · ↑↓ detune',
  echo: '←→ echo time in tempo divisions · ↑↓ feedback',
  tone: '←→ darker to brighter · ↑↓ cut or boost mids',
}
const X = (x: number) => (x - WIDTH / 2) * UNIT
const Y = (y: number) => (y - HEIGHT / 2) * UNIT - 20

/** The same controls sit directly on each miniature. Keep XY areas contiguous
 * within a section and make the middle column wider for the clip and steps. */
function surface(p: Part, [left, top, right, bottom]: Part['rect']): Part {
  const row = layout.findIndex((r) => r.includes(p.kind))
  const col = layout[row].indexOf(p.kind)
  const xs = [left, left + (right - left) * 0.28, right - (right - left) * 0.28, right]
  const ys = [top, top + (bottom - top) * 0.32, bottom - (bottom - top) * 0.32, bottom]
  return {
    ...p,
    name: p.kind.toUpperCase(),
    variant: p.form === 'window' ? 'screen' : p.variant,
    rect: [X(xs[col]), Y(ys[row]), X(xs[col + 1]), Y(ys[row + 1])],
  }
}

const plates = import.meta.glob<string>('../../assets/voyage/[0-9]*.webp', { eager: true, query: '?url', import: 'default' })
export const plateOf = (id: string) => plates[`../../assets/voyage/${id}.webp`]

export function filmEra(era: Era): Era {
  const model = FLEET[era.id]
  const palettes = model.lights.map((c, i) => pal(era.palettes[i].name, c, c, '#eaf6ff', '#071117', c)) as Era['palettes']
  return {
    ...era,
    title: era.id === '1980' ? 'KT-86 NIGHT SHIFT' : era.title,
    blurb: model.blurb,
    palettes,
    ink: '#080e14',
    parts: era.parts.map((p) => surface(p, model.sections[p.vco][3])),
    ports: model.sections.map(([[x, y]], vco) => ({ vco, x: X(x), y: Y(y) })),
    hud: { ...era.hud, edge: model.lights, vco: model.lights, bg: '#081014', fg: '#e0e9e9', radius: 4, hard: false, font: "'Orbitron', sans-serif" },
    sky: {
      mode: 9, colors: ['#03060a', model.planet, ...model.lights],
      grain: 0.25, halftone: 0, misreg: 0.15, scanlines: 0, outlines: 0, rocks: 4,
    },
  }
}
