/**
 * Stable Audio 3 Small in a browser tab (lib/ai/pageSound.ts starts it): its four 4-bit ONNX graphs on ONNX Runtime
 * Web -- on the GPU through WebGPU where the browser has it, else on the CPU (WebAssembly) -- off the main thread,
 * around the pipeline in lib/ai/sa3.ts. The files are the ones lib/ai/tabSound.ts put in the browser's cache, read
 * back by their URLs (fetched from the Hub if one is missing).
 * `init` makes the sessions; `generate` makes one clip and answers it as a 16-bit stereo WAV (transferred).
 */
import type * as Ort from 'onnxruntime-web'
import { PreTrainedTokenizer } from '@huggingface/transformers'
import { sa3Encode, sa3Generate, SA3_DIM, SA3_PER_LATENT, SA3_RATE, SA3_TOKENS, type Sa3From, type Sa3Graphs } from '../lib/ai/sa3'
import type { SoundFrom } from '../lib/ai/soundHost'

export type Sa3Job =
  /** ort: the WebGPU build's binaries, and the plain WebAssembly build's (the CPU path: the only one with the 4-bit
   *  embedding op, GatherBlockQuantized, on the CPU) */
  | { op: 'init'; id: number; base: string; cache: string; ort: { gpu: { mjs: string; wasm: string }; cpu: { mjs: string; wasm: string } }; gpu: boolean; encoder?: string }
  | { op: 'generate'; id: number; prompt: string; seconds: number; steps: number; seed: number; from?: SoundFrom }
export type Sa3Reply =
  | { id: number; op: 'ready'; device: 'webgpu' | 'wasm' }
  | { id: number; op: 'progress'; done: number; of: number }
  | { id: number; op: 'audio'; wav: ArrayBuffer; rate: number; seconds: number; ms: number; seed: number }
  | { id: number; op: 'error'; error: string }

const post = (r: Sa3Reply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(r, transfer)
let graphs: Sa3Graphs | null = null
let encode: ((s: string) => number[]) | null = null
/** the SAME-S encoder (vary / inpaint / continue): loaded the first time a clip is made from another */
let encoderAt: { url: string; cache: string } | null = null
let encoderRun: ((audio: Float32Array, samples: number) => Promise<Float32Array>) | null = null
let makeEncoder: (() => Promise<void>) | null = null

/** a file of the bundle: from the cache the page filled, else the Hub */
async function file(base: string, cacheName: string, path: string): Promise<Uint8Array> {
  const url = `${base}/${path}`
  const cache = await caches.open(cacheName).catch(() => null)
  const hit = await cache?.match(url)
  const res = hit ?? (await fetch(url))
  if (!res.ok) throw new Error(`${path}: ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

/** a GPU through WebGPU -- not a software stand-in for one (slower than the CPU path) */
async function realGpu(): Promise<boolean> {
  type Adapter = { isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } }
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<Adapter | null> } }).gpu
  const a = await gpu?.requestAdapter().catch(() => null)
  return !!a && !a.isFallbackAdapter && !a.info?.isFallbackAdapter
}

async function init(job: Extract<Sa3Job, { op: 'init' }>): Promise<'webgpu' | 'wasm'> {
  const device: 'webgpu' | 'wasm' = job.gpu && (await realGpu()) ? 'webgpu' : 'wasm'
  const ort: typeof Ort = device === 'webgpu' ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm')
  ort.env.wasm.wasmPaths = device === 'webgpu' ? job.ort.gpu : job.ort.cpu
  // threads need a cross-origin-isolated page (SharedArrayBuffer), which a GitHub Pages site isn't
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1
  ort.env.wasm.proxy = false
  ort.env.logLevel = 'error'
  const f = (p: string) => file(job.base, job.cache, p)
  const session = async (name: string) => {
    const man = JSON.parse(new TextDecoder().decode(await f(`onnx/${name}_chunks.json`))) as { chunks: { name: string }[] }
    const externalData = await Promise.all(man.chunks.map(async (c) => ({ path: c.name, data: await f(`onnx/${c.name}`) })))
    return ort.InferenceSession.create(await f(`onnx/${name}.onnx`), {
      executionProviders: device === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
      graphOptimizationLevel: 'all',
      externalData,
    })
  }
  // one at a time: each graph's weights held only while its session is made
  const text = await session('text_encoder_q4')
  const seconds = await session('number_conditioner')
  const dit = await session('dit_q4')
  const decoder = await session('decoder_q4')
  const tok = new PreTrainedTokenizer(JSON.parse(new TextDecoder().decode(await f('tokenizer/tokenizer.json'))), JSON.parse(new TextDecoder().decode(await f('tokenizer/tokenizer_config.json'))))
  encode = (s) => tok.encode(s, { add_special_tokens: false })
  const T = ort.Tensor
  // the encoder: its file (61 MB) fetched -- into the cache, as the rest -- and its session made only when first needed
  encoderAt = job.encoder ? { url: job.encoder, cache: job.cache } : null
  makeEncoder = async () => {
    if (encoderRun) return
    if (!encoderAt) throw new Error('this build has no Stable Audio 3 encoder: clips from words only')
    const c = await caches.open(encoderAt.cache).catch(() => null)
    let res = await c?.match(encoderAt.url)
    if (!res) {
      const got = await fetch(encoderAt.url)
      if (!got.ok) throw new Error(`the encoder: ${got.status}`)
      await c?.put(encoderAt.url, got.clone()).catch(() => {})
      res = got
    }
    const s = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), {
      executionProviders: device === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
      graphOptimizationLevel: 'all',
    })
    encoderRun = async (audio, n) => (await s.run({ audio: new T('float32', audio, [1, 2, n]) })).latents.data as Float32Array
  }
  graphs = {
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
    encode: async (audio, n) => {
      await makeEncoder!()
      return encoderRun!(audio, n)
    },
  }
  return device
}

/** stereo float samples as a 16-bit PCM WAV */
function wavOf(l: Float32Array, r: Float32Array, sr: number): ArrayBuffer {
  const n = l.length
  const b = new ArrayBuffer(44 + n * 4)
  const v = new DataView(b)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 4, true)
  str(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 2, true)
  v.setUint32(24, sr, true)
  v.setUint32(28, sr * 4, true)
  v.setUint16(32, 4, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 4, true)
  const q = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)))
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, q(l[i]), true)
    v.setInt16(46 + i * 4, q(r[i]), true)
  }
  return b
}

/** how loud a stretch is (rms) */
function loudness(x: Float32Array, a: number, b: number) {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, b - a))
}
/** the samples a clip sounds for: its quiet tail left off (a fade to silence leaves nothing to continue from) */
function soundingLength(l: Float32Array, r: Float32Array) {
  const win = 2048
  let whole = 0
  for (let i = 0; i < l.length; i++) whole += l[i] * l[i] + r[i] * r[i]
  const floor = Math.sqrt(whole / Math.max(1, 2 * l.length)) * 0.1
  let end = l.length
  while (end > win * 4 && Math.max(loudness(l, end - win, end), loudness(r, end - win, end)) < floor) end -= win
  return end
}
/** most of a clip a continuation listens to before it (seconds): enough for its rhythm and key, no more work */
const CONTEXT_S = 8

/**
 * A clip from another (SoundFrom) as the pipeline takes it (Sa3From): encoded; for a continuation, its last
 * CONTEXT_S seconds (its quiet tail left off) with new frames after them to fill. `skip`: samples of the answer that
 * are the clip itself (a continuation's), left off what's sent back.
 */
async function fromClip(g: Sa3Graphs, f: SoundFrom): Promise<{ from: Sa3From; seconds: number; skip: number }> {
  if (f.mode === 'continue') {
    const end = soundingLength(f.left, f.right)
    // (the context a whole number of frames, ending where the clip stops sounding: no padding inside what's kept)
    const ctx = Math.max(1, Math.floor(Math.min(CONTEXT_S * SA3_RATE, end) / SA3_PER_LATENT))
    const a = Math.max(0, end - ctx * SA3_PER_LATENT)
    const enc = await sa3Encode(g, f.left.subarray(a, end), f.right.subarray(a, end))
    const more = Math.ceil((f.seconds * SA3_RATE) / SA3_PER_LATENT)
    const frames = ctx + more + ((ctx + more) % 2)
    const latents = new Float32Array(256 * frames)
    for (let c = 0; c < 256; c++) latents.set(enc.latents.subarray(c * enc.frames, c * enc.frames + ctx), c * frames)
    const keep = new Float32Array(frames)
    keep.fill(1, 0, ctx)
    return { from: { mode: 'inpaint', latents, frames, keep }, seconds: (frames * SA3_PER_LATENT) / SA3_RATE, skip: end - a }
  }
  const enc = await sa3Encode(g, f.left, f.right)
  const seconds = f.left.length / SA3_RATE
  if (f.mode === 'vary') return { from: { mode: 'vary', latents: enc.latents, frames: enc.frames, strength: f.strength }, seconds, skip: 0 }
  const keep = new Float32Array(enc.frames).fill(1)
  const from = Math.max(0, Math.floor(Math.min(f.start, f.end) * (f.left.length / SA3_PER_LATENT)))
  const to = Math.min(enc.frames, Math.max(from + 1, Math.ceil(Math.max(f.start, f.end) * (f.left.length / SA3_PER_LATENT))))
  keep.fill(0, from, to)
  return { from: { mode: 'inpaint', latents: enc.latents, frames: enc.frames, keep }, seconds, skip: 0 }
}

async function generate(job: Extract<Sa3Job, { op: 'generate' }>) {
  if (!graphs || !encode) throw new Error('Stable Audio 3 is not loaded')
  const t0 = performance.now()
  const made = job.from ? await fromClip(graphs, job.from) : null
  const [l0, r0] = await sa3Generate(graphs, {
    ids: encode(job.prompt),
    seconds: made ? made.seconds : job.seconds,
    steps: job.steps,
    seed: job.seed,
    from: made?.from,
    onStep: (done, of) => post({ id: job.id, op: 'progress', done, of }),
  })
  // (a continuation answers only what it made: the clip it followed is left off, and the length asked for kept to)
  const skip = made?.skip ?? 0
  const keepLen = job.from?.mode === 'continue' ? Math.round(job.from.seconds * SA3_RATE) : l0.length
  const l = l0.subarray(skip, skip + keepLen)
  const r = r0.subarray(skip, skip + keepLen)
  const wav = wavOf(l, r, SA3_RATE)
  post({ id: job.id, op: 'audio', wav, rate: SA3_RATE, seconds: l.length / SA3_RATE, ms: performance.now() - t0, seed: job.seed }, [wav])
}

// one at a time: a clip asked for while the model loads waits for it
let queue: Promise<unknown> = Promise.resolve()
self.onmessage = (e: MessageEvent<Sa3Job>) => {
  const job = e.data
  queue = queue.then(async () => {
    try {
      if (job.op === 'init') post({ id: job.id, op: 'ready', device: await init(job) })
      else await generate(job)
    } catch (err) {
      post({ id: job.id, op: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  })
}
