import assemblies from './parts.json'
import { projections, type Projection } from './projections'
import { rgb, SHIP_BOX, type Part, type PartKind } from './ship'

/** Coordinates on the Cycles renders, normalized to a width of 700. */
export const WIDTH = 700
export const HEIGHT = WIDTH * 4 / 9
export const UNIT = SHIP_BOX.w / WIDTH
type Triple<T> = [T, T, T]
export interface Miniature extends Projection {
  title: string
  atmosphere: {
    dust: number
    shafts: number
    grain: number
    emf: number
    vignette: number
    tint: Triple<number>
  }
  // Approximate bow, midships and stern volumes for the foreground mist.
  sections: Triple<[number, number, number, number]>
  lights: Triple<string>
  planet: string
  blurb: string
}

export const FLEET: Record<string, Miniature> = {
  1950: {
    title: 'XS-57 ATOMIC SAUCER',
    atmosphere: { dust: 0.9, shafts: 0.85, grain: 0.4, emf: 0.2, vignette: 0.85, tint: [1, 0.78, 0.5] },
    ...projections[1950],
    sections: [[477, 121, 651, 208], [226, 79, 477, 240], [21, 132, 226, 238]],
    lights: ['#ff9467', '#65ffbf', '#ffbf65'], planet: '#f6b06e', blurb: 'a brass and nickel atomic saucer with a jade reactor',
  },
  1960: {
    title: 'S·S·B DREAMBOAT',
    atmosphere: { dust: 0.7, shafts: 0.55, grain: 0.35, emf: 0.15, vignette: 0.6, tint: [1, 0.72, 0.95] },
    ...projections[1960],
    sections: [[477, 90, 618, 178], [270, 69, 477, 215], [90, 90, 270, 215]],
    lights: ['#ffba5b', '#48fff1', '#ff6f94'], planet: '#f286ad', blurb: 'op-art enamel and a single great iris of prismatic glass',
  },
  1970: {
    title: 'HX-77 DEEP SPACE HAULER',
    atmosphere: { dust: 0.95, shafts: 0.95, grain: 0.6, emf: 0.08, vignette: 0.85, tint: [1, 0.8, 0.52] },
    ...projections[1970],
    sections: [[480, 92, 655, 217], [238, 137, 480, 246], [26, 119, 238, 267]],
    lights: ['#ffb047', '#d6f979', '#ff8154'], planet: '#e89755', blurb: 'an ore carrier with a lattice spine and twin cranes',
  },
  1980: {
    title: 'KT-86 NIGHT SHIFT',
    atmosphere: { dust: 0.48, shafts: 0.52, grain: 0.14, emf: 0.1, vignette: 0.87, tint: [0.59, 0.76, 0.83] },
    ...projections[1980],
    sections: [[507, 92, 648, 225], [295, 120, 507, 249], [51, 132, 295, 273]],
    lights: ['#ffb359', '#62e6c6', '#80caff'], planet: '#94bace', blurb: 'a deep-space trucker on the night shift, three freight pods in tow',
  },
  1990: {
    title: 'HX-2K HYPERCRUISER',
    atmosphere: { dust: 0.18, shafts: 0.55, grain: 0.08, emf: 0.12, vignette: 0.6, tint: [0.8, 1, 0.96] },
    ...projections[1990],
    sections: [[467, 109, 646, 191], [243, 116, 467, 211], [25, 122, 243, 242]],
    lights: ['#6afefa', '#c384ff', '#c5ff58'], planet: '#ba8afa', blurb: 'violet glass, liquid chrome and twin hyperdrives',
  },
  2000: {
    title: 'AQUAPOD 2.0 BETA',
    atmosphere: { dust: 0.28, shafts: 0.55, grain: 0.04, emf: 0, vignette: 0.3, tint: [0.86, 0.97, 1] },
    ...projections[2000],
    sections: [[444, 99, 582, 201], [273, 81, 444, 225], [100, 105, 273, 235]],
    lights: ['#67e7ff', '#b6ff68', '#ffad54'], planet: '#60cfde', blurb: 'a jelly bean of transparent polymer with a sunken observation lounge',
  },
  2010: {
    title: 'LONG SHADOW',
    atmosphere: { dust: 0.12, shafts: 0.3, grain: 0.02, emf: 0, vignette: 0.18, tint: [1, 1, 1] },
    ...projections[2010],
    sections: [[470, 110, 622, 208], [253, 110, 470, 246], [23, 162, 253, 258]],
    lights: ['#5af5cc', '#ffcd66', '#ff795f'], planet: '#79c5c7', blurb: 'a streamlined passenger liner in coral and sea green',
  },
  2020: {
    title: 'GLASS NOMAD',
    atmosphere: { dust: 0.35, shafts: 0.4, grain: 0.12, emf: 0, vignette: 0.6, tint: [0.78, 0.8, 1] },
    ...projections[2020],
    sections: [[460, 98, 658, 181], [238, 89, 460, 207], [21, 120, 238, 226]],
    lights: ['#b998ff', '#66fdda', '#ff958b'], planet: '#82b2ef', blurb: 'a pearl and glass nomad with an iridescent canopy',
  },
  2030: {
    title: 'STEEL STARSHIP',
    atmosphere: { dust: 0.4, shafts: 0.75, grain: 0.16, emf: 0, vignette: 0.8, tint: [0.96, 0.98, 1] },
    ...projections[2030],
    sections: [[459, 98, 615, 196], [251, 99, 459, 224], [79, 137, 251, 246]],
    lights: ['#9bdbff', '#ffd176', '#ff8c55'], planet: '#669bf7', blurb: 'a stainless orbiter with a tiled belly and three vacuum engines',
  },
}

/** The exporter binds each control to a set of faces with a common part byte. */
function controls(id: string): Part[] {
  return Object.entries(assemblies[id as keyof typeof assemblies]).map(([key, assembly]) => {
    const [slot, kind] = key.split('.')
    return { id: key, vco: Number(slot)-1, kind: kind as PartKind, ...assembly }
  }).sort((a, b) => a.index - b.index)
}

const surfaces = import.meta.glob<string>('../../assets/voyage/[0-9]*.png', { eager: true, query: '?url', import: 'default' })
export const surfaceOf = (id: string) => surfaces[`../../assets/voyage/${id}.png`]
const plates = import.meta.glob<string>('../../assets/voyage/[0-9]*.webp', { eager: true, query: '?url', import: 'default' })
export const plateOf = (id: string) => plates[`../../assets/voyage/${id}.webp`]

const meshes = import.meta.glob<string>('../../assets/voyage/[0-9]*.bin', { eager: true, query: '?url', import: 'default' })
export const meshOf = (id: string) => meshes[`../../assets/voyage/${id}.bin`]

export const DEFAULT_ERA = '1980'
export const ERAS = Object.entries(FLEET).map(([id, model]) => ({
  ...model,
  id,
  label: id.slice(-2) + 's',
  parts: controls(id),
  lightColors: model.lights.map(rgb),
  planetColor: rgb(model.planet),
}))
export type Era = typeof ERAS[number]
export const eraOf = (id: string): Era => ERAS.find((e) => e.id === id) ?? ERAS.find((e) => e.id === DEFAULT_ERA)!
