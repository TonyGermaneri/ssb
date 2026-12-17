import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { tumble, unpackBelt } from './asteroids'

it('registers each Blender sculpt to its surface maps and keeps it inside the clickable radius', () => {
  const bytes = gunzipSync(readFileSync(new URL('../../assets/voyage/asteroids.bin', import.meta.url)))
  const { count, vertices, width, height, positions, indices, relief, deposits } =
    unpackBelt(Uint8Array.from(bytes).buffer)
  expect(count).toBe(6)
  expect(new Set(indices).size).toBe(vertices)
  expect(Math.max(...indices)).toBeLessThan(vertices)
  for (let layer = 0; layer < count; layer++) {
    let radialError = 0, outer = 0, occlusion = 0
    for (let i = 0; i < vertices; i++) {
      const j = (layer * vertices + i) * 3
      const x = positions[j] / 16384, y = positions[j+1] / 16384, z = positions[j+2] / 16384
      const r = Math.hypot(x, y, z)
      const u = (width + Math.round(Math.atan2(y, x) * width / (2 * Math.PI))) % width
      const v = Math.round(Math.acos(z / r) * (height - 1) / Math.PI)
      const alpha = ((layer * height + v) * width + u) * 4 + 3
      radialError += Math.abs(r - relief[alpha] * 1.25 / 255)
      occlusion += deposits[alpha] / 255
      outer = Math.max(outer, r)
    }
    expect(radialError / vertices).toBeLessThan(.02)
    expect(occlusion / vertices).toBeGreaterThan(.3)
    expect(occlusion / vertices).toBeLessThan(.99)
    // The vertex shader projects with w = 1 - .07*z.
    expect(outer / Math.sqrt(1 - (.07 * outer) ** 2)).toBeLessThan(1.25)
  }
})

it('tumbles through depth without stretching or shearing a rock', () => {
  for (const seed of [0, .31, .68, .92]) {
    const m = tumble(seed, Math.PI / 2)
    const before = tumble(seed, 0)
    expect(Math.hypot(m[2] - before[2], m[8] - before[8])).toBeGreaterThan(.25)
    for (const i of [0, 3, 6]) {
      for (const j of [0, 3, 6]) {
        const dot = m[i]*m[j] + m[i+1]*m[j+1] + m[i+2]*m[j+2]
        expect(dot).toBeCloseTo(i === j ? 1 : 0, 6)
      }
    }
  }
})
