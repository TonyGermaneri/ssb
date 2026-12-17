import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { PAD_IDS } from '../play/padControl'
import { ERAS, eraOf, HEIGHT, meshOf, plateOf, surfaceOf, WIDTH } from './fleet'
import { CAMERAS, EXPOSURES, project, Rig } from './rig'
import { FRAME } from './hullGL'
import { TURN } from './projections'
import { unpackMesh } from './picking'
import { VoyageSignal } from './signal'

it('offers one exterior per decade and defaults to Night Shift', () => {
  expect(ERAS.map((e) => e.id)).toEqual(['1950', '1960', '1970', '1980', '1990', '2000', '2010', '2020', '2030'])
  expect(eraOf('').title).toBe('KT-86 NIGHT SHIFT')
})

describe.each(ERAS)('cinematic $label hull', (era) => {
  it.each(EXPOSURES)('pairs each film with a half-resolution normal and depth map (%s)', suffix => {
    const name = era.id + suffix
    expect(plateOf(name)).toContain(name)
    expect(surfaceOf(name)).toContain(name)
    const webp = readFileSync(new URL(`../../assets/voyage/${name}.webp`, import.meta.url))
    const png = readFileSync(new URL(`../../assets/voyage/${name}.png`, import.meta.url))
    // Extended WebP stores width and height minus one, as 24-bit little-endian integers.
    expect(webp.toString('ascii', 12, 16)).toBe('VP8X')
    expect(webp[20] & 0x10).toBeTruthy()
    expect(png.toString('ascii', 12, 16)).toBe('IHDR')
    const w = png.readUInt32BE(16)
    const h = png.readUInt32BE(20)
    expect([png[24], png[25]]).toEqual([8, 2]) // 8-bit RGB, no alpha
    expect(w * 4).toBe(h * 9)
    expect([webp.readUIntLE(24, 3) + 1, webp.readUIntLE(27, 3) + 1]).toEqual([w * 2, h * 2])
  })

  it('registers the film cameras to the indexed mesh', () => {
    expect(meshOf(era.id)).toContain(era.id)
    expect(era.views).toHaveLength(EXPOSURES.length)
    const data = gunzipSync(readFileSync(new URL(`../../assets/voyage/${era.id}.bin`, import.meta.url)))
    const { vertices, indices } = unpackMesh(Uint8Array.from(data).buffer)
    expect(indices.length).toBeGreaterThan(0)
    expect(indices.every(i => i < vertices.length / 8)).toBe(true)
    const points = new Int16Array(vertices.buffer, vertices.byteOffset, vertices.length / 2)
    for (const [i, gate] of era.views.entries()) {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
      for (let j = 0; j < points.length; j += 4) {
        const [u,v] = project(CAMERAS[i], gate, [points[j]/64, points[j+1]/64, points[j+2]/64])
        left = Math.min(u,left)
        right = Math.max(u,right)
        top = Math.min(v,top)
        bottom = Math.max(v,bottom)
      }
      // Each Blender exposure is centred on the frame with a small safety margin.
      expect(Math.abs(left + right - WIDTH)).toBeLessThan(2)
      expect(Math.abs(top + bottom - HEIGHT)).toBeLessThan(2)
      expect(Math.min(left,top)).toBeGreaterThan(0)
    }
  })

  it('keeps three beam targets and the engine bells in frame through a turn', () => {
    const rig = new Rig(era)
    expect(era.lamps).toHaveLength(3)
    expect(era.jets.length).toBeGreaterThan(0)
    expect(era.jets.length).toBeLessThanOrEqual(4)
    for (const yaw of [0, -TURN, TURN]) {
      for (const pitch of [0, -.166, .166]) {
        rig.update({ yaw, pitch, roll: pitch * .75 })
        const d = rig.deck
        expect(d[0]*d[4] - d[1]*d[3]).toBeGreaterThan(.42)
        for (let i = 0; i < 27; i += 3) {
          expect(rig.lamps[i]).toBeGreaterThan(FRAME.x)
          expect(rig.lamps[i]).toBeLessThan(FRAME.x + FRAME.w)
          expect(rig.lamps[i+1]).toBeGreaterThan(FRAME.y)
          expect(rig.lamps[i+1]).toBeLessThan(FRAME.y + FRAME.h)
        }
        for (let i = 0; i < era.jets.length; i++) {
          const [x,y,r,depth] = rig.jets.slice(i*4, i*4+4)
          expect(x - r).toBeGreaterThan(FRAME.x)
          expect(y - r).toBeGreaterThan(FRAME.y)
          expect(y + r).toBeLessThan(FRAME.y + FRAME.h)
          expect(r).toBeGreaterThan(0)
          expect(Math.abs(depth)).toBeLessThan(400)
          const [dx, dy] = rig.axes.slice(i*3, i*3+2)
          expect(Math.hypot(dx,dy)).toBeCloseTo(1)
          expect(dx).toBeLessThan(0)
        }
      }
    }
  })
  it('binds every triangle to one named instrument part', () => {
    expect(era.parts).toHaveLength(27)
    expect(new Set(era.parts.map((p) => p.id)).size).toBe(27)
    for (const vco of [0, 1, 2]) {
      expect(era.parts.filter((p) => p.vco === vco).map((p) => p.kind).sort()).toEqual([...PAD_IDS, 'garden'].sort())
    }
    const data = gunzipSync(readFileSync(new URL(`../../assets/voyage/${era.id}.bin`, import.meta.url)))
    const { parts, indices } = unpackMesh(Uint8Array.from(data).buffer)
    const tags = new Set(parts)
    expect(tags.size).toBe(27)
    for (const [i, p] of era.parts.entries()) {
      expect(p.name).toBeTruthy()
      expect(p.index).toBe(i+1)
      expect(tags.has(p.index)).toBe(true)
    }
    for (let j = 0; j < indices.length; j += 3) {
      const id = parts[indices[j]]
      if (parts[indices[j+1]] !== id || parts[indices[j+2]] !== id) throw new Error('Mixed assembly triangle')
    }
  })
})

const tone = (frequency: number) => Float32Array.from({ length: 2048 }, (_, i) => 0.24 * Math.sin(i * 2 * Math.PI * frequency / 48000))

describe('VCO lighting', () => {
  it('separates low, mid and high energy and preserves the actual waveform', () => {
    for (const [hz, dominant] of [[94, 'bass'], [1125, 'middle'], [9000, 'treble']] as const) {
      const s = new VoyageSignal()
      s.update('one', 1, tone(hz), 0.05, 48000)
      expect(s[dominant]).toBeGreaterThan(0.6)
      for (const band of ['bass', 'middle', 'treble'] as const) {
        if (band !== dominant) expect(s[band]).toBeLessThan(0.1)
      }
      expect(s.wave.some((v) => v > 128)).toBe(true)
    }
  })
  it('holds duplicate plugin reports without retriggering and releases on silence', () => {
    const s = new VoyageSignal()
    const audio = tone(94)
    s.update('one', 3, audio, 1/60, 48000)
    expect(s.attack).toBe(1)
    for (let i = 0; i < 60; i++) s.update('one', 3, audio, 1/60, 48000)
    expect(s.level).toBeGreaterThan(0.6)
    expect(s.attack).toBeLessThan(0.01)
    for (let i = 0; i < 60; i++) s.update('one', 0, audio, 1/60, 48000)
    expect(s.level).toBeLessThan(0.01)
    expect(s.bass).toBeLessThan(0.01)
    expect(s.wave.every((v) => v === 128)).toBe(true)
  })
  it('does not transfer energy between layers, even with matching sequence numbers', () => {
    const s = new VoyageSignal()
    s.update('one', 1, tone(94), 0.05, 48000)
    s.update('two', 1, tone(9000), 0.05, 48000)
    expect(s.bass).toBeLessThan(.1)
    expect(s.treble).toBeGreaterThan(.6)
    s.update('', 0, tone(94), 0.05, 48000)
    expect(s.level + s.attack + s.treble).toBe(0)
  })
})
