import type { PadId } from '../play/padControl'

export const SHIP_BOX = { x: -820, y: -420, w: 1640, h: 840 }
export const SECTION_NAMES = ['BOW', 'MIDSHIPS', 'STERN']
export const HIGHLIGHT = '#eaf6ff'
export const DEEP = '#071117'
export const INK = '#080e14'

export type PartKind = PadId | 'garden'
export interface Part {
  id: string
  vco: number
  kind: PartKind
  name: string
  index: number
  travel?: number
}

export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
