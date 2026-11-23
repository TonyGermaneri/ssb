/**
 * Stable Audio 3 Small from a clip (sa3.ts `from`): vary, inpaint and continue, against the real graphs and the SAME-S
 * encoder, run by onnxruntime-node on the CPU. Needs the bundle on disk and the encoder, so it only runs when asked:
 *
 *   SSB_SA3_DIR=<bundle> SSB_SA3_ENC=<encoder .onnx> SSB_SA3_CLIP=<a 44.1 kHz stereo WAV> SSB_SA3_OUT=<dir for WAVs> \
 *     npx vitest run src/lib/ai/sa3from.live.test.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sa3Encode, sa3Generate, SA3_DIM, SA3_PER_LATENT, SA3_RATE, SA3_TOKENS, type Sa3Graphs } from './sa3'
import { readPcmWav } from './audio'

const dir = process.env.SSB_SA3_DIR ?? ''
const encPath = process.env.SSB_SA3_ENC ?? ''
const clipPath = process.env.SSB_SA3_CLIP ?? ''
const out = process.env.SSB_SA3_OUT ?? ''

async function graphs(): Promise<{ g: Sa3Graphs; encode: (s: string) => number[] }> {
  const ort = await import('onnxruntime-node')
  const { PreTrainedTokenizer } = await import('@huggingface/transformers')
  const session = async (name: string) => {
    const man = JSON.parse(readFileSync(`${dir}/onnx/${name}_chunks.json`, 'utf8')) as { chunks: { name: string }[] }
    return ort.InferenceSession.create(readFileSync(`${dir}/onnx/${name}.onnx`), {
      executionProviders: ['cpu'],
      externalData: man.chunks.map((c) => ({ path: c.name, data: readFileSync(`${dir}/onnx/${c.name}`) })),
    } as never)
  }
  const [text, seconds, dit, decoder] = await Promise.all([session('text_encoder_q4'), session('number_conditioner'), session('dit_q4'), session('decoder_q4')])
  const encoder = await ort.InferenceSession.create(readFileSync(encPath), { executionProviders: ['cpu'] })
  const tok = new PreTrainedTokenizer(JSON.parse(readFileSync(`${dir}/tokenizer/tokenizer.json`, 'utf8')), JSON.parse(readFileSync(`${dir}/tokenizer/tokenizer_config.json`, 'utf8')))
  const T = ort.Tensor
  const g: Sa3Graphs = {
    text: async (ids, mask) => (await text.run({ input_ids: new T('int64', ids, [1, SA3_TOKENS]), attention_mask: new T('int64', mask, [1, SA3_TOKENS]) })).last_hidden_state.data as Float32Array,
    seconds: async (s) => (await seconds.run({ seconds: new T('float32', new Float32Array([s]), [1]) })).embedding.data as Float32Array,
    dit: async (x, t, cross, global, local, mask, L) =>
      (
        await dit.run({
          x: new T('float32', x, [1, 256, L]),
          t: new T('float32', new Float32Array([t]), [1]),
          cross_attn_cond: new T('float32', cross, [1, SA3_TOKENS + 1, SA3_DIM]),
          global_embed: new T('float32', global, [1, SA3_DIM]),
          local_add_cond: new T('float32', local, [1, SA3_TOKENS + 1, L]),
          padding_mask: new T('bool', mask, [1, L]),
        })
      ).out.data as Float32Array,
    decode: async (lat, L) => (await decoder.run({ latents: new T('float32', lat, [1, 256, L]) })).audio.data as Float32Array,
    encode: async (audio, n) => (await encoder.run({ audio: new T('float32', audio, [1, 2, n]) })).latents.data as Float32Array,
  }
  return { g, encode: (s) => tok.encode(s, { add_special_tokens: false }) }
}

const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, b - a))
}
/** how alike two stretches are (waveform correlation) */
const corr = (x: Float32Array, y: Float32Array, a: number, b: number) => {
  let xy = 0, xx = 0, yy = 0
  for (let i = a; i < b; i++) (xy += x[i] * y[i]), (xx += x[i] * x[i]), (yy += y[i] * y[i])
  return xy / Math.sqrt(xx * yy + 1e-12)
}

describe.skipIf(!dir || !encPath || !clipPath)('Stable Audio 3 Small from a clip: vary, inpaint, continue', () => {
  it('varies a clip at a strength, inpaints a stretch keeping the rest, and continues it', { timeout: 900_000 }, async () => {
    const { g, encode } = await graphs()
    const pcm = readPcmWav(readFileSync(clipPath).buffer as ArrayBuffer)!
    expect(pcm.rate).toBe(SA3_RATE)
    const [L0, R0] = pcm.channels.length > 1 ? pcm.channels : [pcm.channels[0], pcm.channels[0]]
    const enc = await sa3Encode(g, L0, R0)
    const seconds = L0.length / SA3_RATE
    const ids = encode(process.env.SSB_SA3_PROMPT ?? 'warm analog synth pad, slow evolving, C minor, lush')
    const save = async (name: string, l: Float32Array, r: Float32Array) => {
      if (!out) return
      mkdirSync(out, { recursive: true })
      const { encodeWav } = await import('../wav')
      writeFileSync(`${out}/${name}.wav`, Buffer.from(await encodeWav([l, r], SA3_RATE).arrayBuffer()))
    }
    await save('0-original', L0, R0)

    // vary: the lower the strength, the more of the clip is left
    const alike: number[] = []
    for (const strength of [0.3, 0.6, 0.9]) {
      const t0 = performance.now()
      const [l, r] = await sa3Generate(g, { ids, seconds, seed: 5, from: { mode: 'vary', latents: enc.latents, frames: enc.frames, strength } })
      expect(l.length).toBe(L0.length)
      expect(rms(l)).toBeGreaterThan(0.01)
      alike.push(corr(L0, l, 0, l.length))
      process.stderr.write(`vary ${strength}: ${((performance.now() - t0) / 1000).toFixed(1)} s, waveform corr with the original ${alike.at(-1)!.toFixed(3)}\n`)
      await save(`1-vary-${strength}`, l, r)
    }
    expect(alike[0]).toBeGreaterThan(alike[2])

    // inpaint the middle 40 %: outside it, the clip as it was (the codec's round trip aside)
    const keep = new Float32Array(enc.frames).fill(1)
    const a = Math.floor(enc.frames * 0.3)
    const b = Math.ceil(enc.frames * 0.7)
    keep.fill(0, a, b)
    const [il, ir] = await sa3Generate(g, { ids, seconds, seed: 9, from: { mode: 'inpaint', latents: enc.latents, frames: enc.frames, keep } })
    const keptEnd = (a - 1) * SA3_PER_LATENT
    const madeA = (a + 1) * SA3_PER_LATENT
    const madeB = (b - 1) * SA3_PER_LATENT
    const keptCorr = corr(L0, il, 0, keptEnd)
    const madeCorr = corr(L0, il, madeA, madeB)
    process.stderr.write(`inpaint: kept part corr ${keptCorr.toFixed(3)}, regenerated part corr ${madeCorr.toFixed(3)}, regenerated rms ${rms(il, madeA, madeB).toFixed(3)}\n`)
    expect(keptCorr).toBeGreaterThan(0.85)
    expect(rms(il, madeA, madeB)).toBeGreaterThan(0.01)
    await save('2-inpaint-middle', il, ir)

    // continue: the clip, then 4 s more made to follow it
    const more = Math.ceil((4 * SA3_RATE) / SA3_PER_LATENT / 2) * 2
    const frames = enc.frames + more
    const lat = new Float32Array(256 * frames)
    for (let c = 0; c < 256; c++) lat.set(enc.latents.subarray(c * enc.frames, (c + 1) * enc.frames), c * frames)
    const keepC = new Float32Array(frames).fill(0)
    keepC.fill(1, 0, enc.frames)
    const [cl, cr] = await sa3Generate(g, { ids, seconds: (frames * SA3_PER_LATENT) / SA3_RATE, seed: 13, from: { mode: 'inpaint', latents: lat, frames, keep: keepC } })
    expect(cl.length).toBeGreaterThan(L0.length + 3 * SA3_RATE)
    const tail = rms(cl, L0.length + SA3_RATE, cl.length)
    process.stderr.write(`continue: ${((cl.length - L0.length) / SA3_RATE).toFixed(1)} s more, its rms ${tail.toFixed(3)}; the clip's part corr ${corr(L0, cl, 0, L0.length - SA3_PER_LATENT).toFixed(3)}\n`)
    expect(tail).toBeGreaterThan(0.01)
    await save('3-continue-4s', cl, cr)
  })
})
