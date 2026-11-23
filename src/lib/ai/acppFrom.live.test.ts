/**
 * GROW FROM through audio.cpp, as the app and plugin ask it (soundHost requestFor, fromRequest): the very request SSB
 * builds, posted to a running audiocpp_server with Stable Audio 3 Small Music loaded as "sound". Only when asked:
 *
 *   SSB_ACPP_URL=http://127.0.0.1:18731 SSB_SA3_CLIP=<a 44.1 kHz stereo WAV> SSB_SA3_OUT=<dir> \
 *     npx vitest run src/lib/ai/acppFrom.live.test.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fromRequest, requestFor, type SoundFrom } from './soundHost'
import { readPcmWav } from './audio'
import { soundModelFrom } from './soundModels'
import { wavBase64 } from './clipFrom'

const url = process.env.SSB_ACPP_URL ?? ''
const clipPath = process.env.SSB_SA3_CLIP ?? ''
const out = process.env.SSB_SA3_OUT ?? ''

const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, b - a))
}
const corr = (x: Float32Array, y: Float32Array, a: number, b: number) => {
  let xy = 0, xx = 0, yy = 0
  for (let i = a; i < b; i++) (xy += x[i] * y[i]), (xx += x[i] * x[i]), (yy += y[i] * y[i])
  return xy / Math.sqrt(xx * yy + 1e-12)
}

describe.skipIf(!url || !clipPath)('GROW FROM through audio.cpp, as the plugin asks it', () => {
  it('varies, inpaints and continues a clip', { timeout: 600_000 }, async () => {
    const m = soundModelFrom('stable-audio-3-small-music-q8')!
    const pcm = readPcmWav(readFileSync(clipPath).buffer as ArrayBuffer)!
    const [L, R] = [pcm.channels[0], pcm.channels[pcm.channels.length > 1 ? 1 : 0]]
    const ask = async (from: SoundFrom, seed: number) => {
      const request = requestFor(m, { prompt: '128 BPM tech house drum loop, punchy kick, crisp hats', seconds: 4, from }, seed)
      const res = await fetch(`${url}/v1/tasks/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'sound', request }) })
      expect(res.status).toBe(200)
      const j = (await res.json()) as Record<string, unknown>
      const find = (o: unknown): string | null => {
        if (typeof o === 'string' && o.length > 1000) return o
        if (o && typeof o === 'object') for (const v of Object.values(o)) { const f = find(v); if (f) return f }
        return null
      }
      let wav = Uint8Array.from(atob(find(j)!), (c) => c.charCodeAt(0)).buffer
      // (as NativeSoundHost.generate does: a continuation cut to what it made)
      if (from.mode === 'continue') {
        const at = fromRequest(from, m.maxSeconds)
        const p = readPcmWav(wav)!
        const end = Math.min(p.channels[0].length, at.skip + at.keep)
        wav = Uint8Array.from(atob(wavBase64(p.channels[0].subarray(at.skip, end), p.channels[1].subarray(at.skip, end))), (c) => c.charCodeAt(0)).buffer
      }
      const y = readPcmWav(wav)!
      if (out) {
        mkdirSync(out, { recursive: true })
        writeFileSync(`${out}/${from.mode}-${seed}.wav`, Buffer.from(wav))
      }
      return y.channels[0]
    }
    const v = await ask({ mode: 'vary', left: L, right: R, strength: 0.4 }, 7)
    const vc = corr(L, v, 0, Math.min(L.length, v.length))
    const ip = await ask({ mode: 'inpaint', left: L, right: R, start: 0.4, end: 0.7 }, 7)
    const kept = corr(L, ip, 0, Math.floor(L.length * 0.35))
    const made = corr(L, ip, Math.floor(L.length * 0.45), Math.floor(L.length * 0.65))
    // a continuation, as makeSound tries it: another seed while it comes back silent
    let c: Float32Array = new Float32Array(0)
    for (const seed of [1, 2, 3, 4]) {
      c = await ask({ mode: 'continue', left: L, right: R, seconds: 4 }, seed)
      if (rms(c) > 0.005) break
    }
    process.stderr.write(`vary 0.4: corr ${vc.toFixed(3)}; inpaint 40-70%: kept ${kept.toFixed(3)}, made ${made.toFixed(3)}; continue: ${(c.length / 44100).toFixed(2)} s, rms ${rms(c).toFixed(3)}\n`)
    expect(vc).toBeGreaterThan(0.4)
    expect(kept).toBeGreaterThan(0.85)
    expect(made).toBeLessThan(kept)
    expect(c.length).toBeCloseTo(4 * 44100, -3)
    expect(rms(c)).toBeGreaterThan(0.005)
  })
})
