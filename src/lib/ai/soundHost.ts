/**
 * The sound models' host, as the page reaches it: the SSB app or plugin (native/plugin/SoundHost), through the
 * `ssbSound` native function. It downloads models, runs one at a time in audio.cpp (a helper process, out of the
 * DAW's), and generates clips with it. A browser tab has none: there only the models SSB runs in its page (MusicGen)
 * can play, their files fetched by the page itself (tabSound.ts).
 */
import { callNative, inNative } from '../../native/bridge'
import { AiError } from './types'
import type { SoundModelInfo } from './soundModels'
import { continueContext, FRAME, wavBase64 } from './clipFrom'
import { readPcmWav } from './audio'

export interface SoundTask {
  kind: 'download' | 'load' | 'generate'
  /** the model's id */
  model: string
  /** it ends with the model loaded (a load, or a download that loads after) */
  loads?: boolean
  message: string
  done: number
  total: number
  /** 0..1, or null when it can't tell (loading, generating) */
  progress: number | null
  /** seconds since it began */
  elapsed: number
}

export interface SoundStatus {
  /** this build carries the helper */
  available: boolean
  backend: string
  helper: 'stopped' | 'starting' | 'running'
  loaded?: { id: string; label: string; family: string; loadSeconds: number }
  task?: SoundTask
  /** the last download or load that failed (or was cancelled) */
  error?: { model: string; message: string }
  modelsDir: string
}

export interface SoundCheck {
  id: string
  downloaded: boolean
  /** bytes still to download */
  missing: number
}

export interface SoundRequest {
  prompt: string
  negative_prompt?: string
  seconds?: number
  steps?: number
  guidance?: number
  seed?: number
  /** words to sing (a model that sings: SoundModelInfo.lyrics); others ignore them */
  lyrics?: string
  /** a clip to make it from, not only words (canGrowFrom: Stable Audio 3 Small Music); others ignore it */
  from?: SoundFrom
}

/**
 * A clip from another (Stable Audio 3's audio-to-audio and inpainting, lib/ai/sa3.ts): stereo at 44.1 kHz.
 *   vary      the clip, regenerated with `strength` of it let go (0.05: nearly itself .. 0.95: hardly any of it left)
 *   inpaint   the stretch `start`..`end` (fractions of it) made anew, the rest of it kept
 *   continue  `seconds` more made to follow it (the answer is only the new part)
 */
export type SoundFrom =
  | { mode: 'vary'; left: Float32Array; right: Float32Array; strength: number }
  | { mode: 'inpaint'; left: Float32Array; right: Float32Array; start: number; end: number }
  | { mode: 'continue'; left: Float32Array; right: Float32Array; seconds: number }

/**
 * `m` can make a clip from another here: Stable Audio 3 Small Music -- in the app and plugin by audio.cpp (its init
 * audio and inpainting), in a browser tab by its browser form (the page's SAME-S encoder).
 */
export const canGrowFrom = (m: SoundModelInfo | null | undefined): boolean => {
  if (!m) return false
  if (inNative()) return !!m.fromAudio
  const here = hereForm(m)
  return !!here.page && here.engine === 'sa3'
}

/**
 * audio.cpp's part of a request made from a clip (SoundFrom): the clip as a WAV, its options, and its length. VARY is
 * its init audio (`init_noise_level`: how much of the clip is let go), INPAINT its inpainting over FROM..TO, CONTINUE
 * inpainting over new seconds after the clip's last CONTEXT_S (clipFrom.ts) -- its answer then cut to the new part
 * (`skip` samples in, `keep` long).
 */
export function fromRequest(f: SoundFrom, maxSeconds: number): { audio_base64: string; options: Record<string, string | number>; skip: number; keep: number } {
  const RATE = 44100
  const round1 = (x: number) => Math.round(x * 1000) / 1000
  if (f.mode === 'continue') {
    const ctx = continueContext(f.left, f.right)
    const ctxS = (ctx.frames * FRAME) / RATE
    const total = Math.min(maxSeconds, ctxS + f.seconds)
    return {
      audio_base64: wavBase64(ctx.left, ctx.right),
      options: { duration_sec: round1(total), audio_input_kind: 'inpaint_audio', inpaint_mask_start_sec: String(round1(ctxS)), inpaint_mask_end_sec: String(round1(total)) },
      skip: ctx.frames * FRAME,
      keep: Math.round((total - ctxS) * RATE),
    }
  }
  const n = Math.min(f.left.length, Math.round(maxSeconds * RATE))
  const seconds = n / RATE
  const audio_base64 = wavBase64(f.left.subarray(0, n), f.right.subarray(0, n))
  if (f.mode === 'vary')
    return { audio_base64, options: { duration_sec: round1(seconds), audio_input_kind: 'init_audio', init_noise_level: Math.min(1, Math.max(0.01, f.strength)) }, skip: 0, keep: n }
  const a = Math.min(f.start, f.end) * seconds
  const b = Math.max(f.start, f.end) * seconds
  return { audio_base64, options: { duration_sec: round1(seconds), audio_input_kind: 'inpaint_audio', inpaint_mask_start_sec: String(round1(a)), inpaint_mask_end_sec: String(round1(Math.max(b, a + 0.1))) }, skip: 0, keep: n }
}

export interface SoundClip {
  wav: ArrayBuffer
  rate: number
  channels: number
  seed: number
  /** the model's id */
  model: string
  /** how long it took, s */
  elapsed: number
}

/** what the tools and the settings need of a host (the native one, or a stand-in in tests) */
export interface SoundHostApi {
  status(): Promise<SoundStatus>
  check(models: SoundModelInfo[]): Promise<SoundCheck[]>
  load(model: SoundModelInfo): Promise<void>
  download(model: SoundModelInfo): Promise<void>
  unload(): Promise<void>
  cancel(): Promise<void>
  remove(model: SoundModelInfo): Promise<void>
  generate(model: SoundModelInfo, req: SoundRequest): Promise<SoundClip>
}

/** some sound model can run here: every model in the app and the plugin, the page's own (MusicGen) in a browser tab */
export const soundModelsAvailable = () => true
/** whether `m` can run here (audio.cpp's need the app or the plugin, unless they have a browser form) */
export const canRunHere = (m: SoundModelInfo | null | undefined): boolean => !!m && (inNative() || !!m.page || !!m.web)

/**
 * The model as it runs here: in a browser tab, one with a browser form (SoundModelInfo.web) becomes that -- a page
 * model with the web files, engine and limits, under the same id. Everywhere else, and for the rest, the model itself.
 */
export function hereForm(m: SoundModelInfo): SoundModelInfo
export function hereForm(m: SoundModelInfo | null | undefined): SoundModelInfo | null
export function hereForm(m: SoundModelInfo | null | undefined): SoundModelInfo | null {
  if (!m) return null
  if (!m.web || inNative()) return m
  const w = m.web
  return { ...m, page: true, engine: w.engine, hub: w.hub, files: w.files, main: w.files[0]?.path ?? '', maxSeconds: w.maxSeconds, memoryGb: w.memoryGb, strengths: w.strengths }
}

/** a model as the native side takes it (plus the token, for gated files) */
const specOf = (m: SoundModelInfo, token?: string) => ({ id: m.id, label: m.label, family: m.family, task: m.task, main: m.main, files: m.files, ...(m.gated && token ? { token } : {}) })

/** audio.cpp's request for one clip (from a clip too, where the model takes one: SoundModelInfo.fromAudio) */
export function requestFor(m: SoundModelInfo, req: SoundRequest, seed: number) {
  const from = req.from && m.fromAudio ? fromRequest(req.from, m.maxSeconds) : null
  return {
    text: req.prompt,
    seed,
    options: {
      duration_sec: Math.round(Math.min(Math.max(req.seconds ?? 5, 0.5), m.maxSeconds) * 10) / 10,
      [m.stepsOption]: req.steps ?? m.defaultSteps,
      guidance_scale: req.guidance ?? m.defaultGuidance,
      ...(req.negative_prompt ? { negative_prompt: req.negative_prompt } : {}),
      ...(m.lyrics && req.lyrics?.trim() ? { lyrics: req.lyrics.trim() } : {}),
      ...(m.extraOptions ?? {}),
      ...(from?.options ?? {}),
    },
    ...(from ? { audio_base64: from.audio_base64 } : {}),
  }
}

/** a PCM WAV's samples `skip`..`skip + keep` (per channel), as a WAV again; the WAV as it was if it can't be read */
function cutWav(wav: ArrayBuffer, at: { skip: number; keep: number }): ArrayBuffer {
  const pcm = readPcmWav(wav)
  if (!pcm) return wav
  const [l, r] = [pcm.channels[0], pcm.channels[pcm.channels.length > 1 ? 1 : 0]]
  const end = Math.min(l.length, at.skip + at.keep)
  const b64 = wavBase64(l.subarray(at.skip, end), r.subarray(at.skip, end), pcm.rate)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

/** base64 as bytes: decoded natively (a data: URL fetched), off this thread; the byte loop where that can't be */
async function fromBase64(data: string): Promise<ArrayBuffer> {
  try {
    return await (await fetch(`data:application/octet-stream;base64,${data}`)).arrayBuffer()
  } catch {
    /* below */
  }
  const bin = atob(data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.buffer
}

type Reply = { error?: unknown } & Record<string, unknown>

/** a native reply's failure as words, or '' when it didn't fail */
export function errorText(r: unknown): string {
  if (!r || typeof r !== 'object' || Array.isArray(r) || !('error' in r)) return ''
  const e = (r as Reply).error
  return typeof e === 'string' ? e : ''
}

export class NativeSoundHost implements SoundHostApi {
  constructor(private readonly token: () => string = () => '') {}

  private async call<T>(op: string, extra: object = {}): Promise<T> {
    if (!inNative()) throw new AiError('sound models run in the SSB app or plugin, not in a browser tab', 'request')
    const r = await callNative<Reply>('ssbSound', { op, ...extra })
    // a failed call answers { error: "why" }; a status answers error: { model, message } -- the last download or
    // load that failed, which is news, not this call failing
    const why = errorText(r)
    if (why) throw new AiError(why, 'request')
    return r as T
  }

  status() {
    return this.call<SoundStatus>('status')
  }
  check(models: SoundModelInfo[]) {
    return this.call<SoundCheck[]>('check', { models: models.map((m) => specOf(m)) })
  }
  async load(m: SoundModelInfo) {
    await this.call('load', { model: specOf(m, this.token()) })
  }
  async download(m: SoundModelInfo) {
    await this.call('download', { model: specOf(m, this.token()) })
  }
  async unload() {
    await this.call('unload')
  }
  async cancel() {
    await this.call('cancel')
  }
  async remove(m: SoundModelInfo) {
    await this.call('remove', { model: specOf(m) })
  }
  async generate(m: SoundModelInfo, req: SoundRequest): Promise<SoundClip> {
    const seed = req.seed ?? Math.floor(Math.random() * 2 ** 31)
    const r = await this.call<{ audio: string; sample_rate: number; channels: number; elapsed: number; model: string }>('generate', { request: requestFor(m, req, seed) })
    if (!r.audio) throw new AiError('the sound model answered without audio', 'server')
    let wav = await fromBase64(r.audio)
    // a continuation: only what it made, after the clip it followed
    if (req.from?.mode === 'continue' && m.fromAudio) wav = cutWav(wav, fromRequest(req.from, m.maxSeconds))
    return { wav, rate: r.sample_rate, channels: r.channels, seed, model: r.model, elapsed: Math.round(r.elapsed * 10) / 10 }
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new AiError('Stopped', 'aborted'))
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(new AiError('Stopped', 'aborted'))), { once: true })
  })

/**
 * Load `model` (downloading what's missing first) and wait until it's loaded or fails, reporting progress; stopping
 * cancels it on the host.
 */
export async function loadAndWait(host: SoundHostApi, model: SoundModelInfo, onStatus?: (s: SoundStatus) => void, signal?: AbortSignal, pollMs = 500): Promise<SoundStatus> {
  const before = await host.status()
  if (before.loaded?.id === model.id && !before.task) return before
  // a load already under way (a cancelled generation reloads its model) is waited for; anything else is asked
  if (!(before.task?.model === model.id && before.task.loads)) await host.load(model)
  const onAbort = () => void host.cancel().catch(() => {})
  signal?.addEventListener('abort', onAbort)
  try {
    for (;;) {
      await sleep(pollMs, signal)
      const s = await host.status()
      onStatus?.(s)
      if (s.loaded?.id === model.id && !s.task) return s
      if (!s.task) {
        if (s.error?.model === model.id) throw new AiError(s.error.message, s.error.message === 'cancelled' ? 'aborted' : 'request')
        throw new AiError(`loading ${model.label} stopped without saying why`, 'server')
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

/** the generation, cancelled on the host when stopped (audio.cpp can't stop part way: the model reloads) */
export async function generateWithStop(host: SoundHostApi, model: SoundModelInfo, req: SoundRequest, signal?: AbortSignal): Promise<SoundClip> {
  const onAbort = () => void host.cancel().catch(() => {})
  signal?.addEventListener('abort', onAbort)
  try {
    const clip = await host.generate(model, req)
    if (signal?.aborted) throw new AiError('Stopped', 'aborted')
    return clip
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}
