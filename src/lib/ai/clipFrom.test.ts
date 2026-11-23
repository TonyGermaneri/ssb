import { describe, expect, it } from 'vitest'
import { continueContext, CONTEXT_S, FRAME, soundingLength, wavBase64 } from './clipFrom'
import { fromRequest, requestFor } from './soundHost'
import { readPcmWav } from './audio'
import { soundModelFrom } from './soundModels'

const RATE = 44100
const tone = (seconds: number, hz = 220, amp = 0.4) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / RATE))
const withTail = (sound: Float32Array, silentS: number) => {
  const out = new Float32Array(sound.length + Math.round(silentS * RATE))
  out.set(sound)
  return out
}
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer

describe('GROW FROM\'s clip', () => {
  it('a continuation follows the clip as it sounds: its quiet tail left off, its last 8 s, whole frames', () => {
    const l = withTail(tone(12), 3)
    expect(soundingLength(l, l)).toBeLessThanOrEqual(12 * RATE + 2048)
    expect(soundingLength(l, l)).toBeGreaterThan(12 * RATE - 2048)
    const c = continueContext(l, l)
    expect(c.left.length).toBe(c.frames * FRAME)
    expect(c.frames).toBe(Math.floor((CONTEXT_S * RATE) / FRAME))
    // a short one: all of it
    const short = continueContext(tone(2), tone(2))
    expect(short.frames).toBe(Math.floor((2 * RATE) / FRAME))
  })

  it('a clip as a WAV reads back as itself', () => {
    const l = tone(0.5)
    const r = tone(0.5, 330)
    const pcm = readPcmWav(unb64(wavBase64(l, r)))!
    expect(pcm.rate).toBe(RATE)
    expect(pcm.channels.length).toBe(2)
    expect(pcm.channels[1].length).toBe(r.length)
    expect(Math.abs(pcm.channels[1][100] - r[100])).toBeLessThan(1e-4)
  })

  it('audio.cpp is asked for VARY as its init audio, INPAINT as its inpainting, CONTINUE as inpainting past the clip', () => {
    const l = tone(10)
    const vary = fromRequest({ mode: 'vary', left: l, right: l, strength: 0.4 }, 60)
    expect(vary.options).toMatchObject({ audio_input_kind: 'init_audio', init_noise_level: 0.4, duration_sec: 10 })
    const inpaint = fromRequest({ mode: 'inpaint', left: l, right: l, start: 0.3, end: 0.6 }, 60)
    expect(inpaint.options).toMatchObject({ audio_input_kind: 'inpaint_audio', inpaint_mask_start_sec: '3', inpaint_mask_end_sec: '6', duration_sec: 10 })
    const cont = fromRequest({ mode: 'continue', left: l, right: l, seconds: 4 }, 60)
    const ctxS = (Math.floor((CONTEXT_S * RATE) / FRAME) * FRAME) / RATE
    expect(cont.options.audio_input_kind).toBe('inpaint_audio')
    expect(Number(cont.options.inpaint_mask_start_sec)).toBeCloseTo(ctxS, 2)
    expect(Number(cont.options.duration_sec)).toBeCloseTo(ctxS + 4, 2)
    expect(cont.skip).toBe(Math.floor((CONTEXT_S * RATE) / FRAME) * FRAME)
    expect(cont.keep).toBe(Math.round(4 * RATE))
    // the WAV sent is the context
    expect(readPcmWav(unb64(cont.audio_base64))!.channels[0].length).toBe(cont.skip)
  })

  it('a request carries the clip only for a model audio.cpp can make clips from a clip with', () => {
    const l = tone(4)
    const from = { mode: 'vary' as const, left: l, right: l, strength: 0.5 }
    const sa3 = requestFor(soundModelFrom('stable-audio-3-small-music-q8')!, { prompt: 'a pad', seconds: 4, from }, 1)
    expect(sa3).toHaveProperty('audio_base64')
    expect(sa3.options).toMatchObject({ audio_input_kind: 'init_audio', init_noise_level: 0.5 })
    const moss = requestFor(soundModelFrom('moss')!, { prompt: 'a door', seconds: 4, from }, 1)
    expect(moss).not.toHaveProperty('audio_base64')
    expect(moss.options).not.toHaveProperty('audio_input_kind')
  })
})
