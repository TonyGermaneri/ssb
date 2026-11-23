/**
 * The agent's sound models: text-to-audio models (MOSS-SoundEffect v2, Stable Audio 3 Small, Stable Audio Open 1.0,
 * or a GGUF the user points at) that the SSB app or plugin runs natively (soundHost.ts). The agent treats them as
 * sub-agents: it sees which are there, loads or switches one (asking the user first when that means a download),
 * and briefs the loaded one with a caption to generate a clip, which lands on the board as a new sample.
 */
import type { useBoard } from '../../stores/board'
import type { Sound } from '../../types'
import type { AgentTool, ToolReply } from './agent'
import { clipAsync } from '../analysis'
import type { clipPitch } from './audio'
import { DEFAULT_SOUND_MODEL, downloadBytes, TAB_SOUND_MODEL, fmtBytes, SOUND_MODELS, soundModelFrom, type SoundModelInfo } from './soundModels'
import { canRunHere, generateWithStop, hereForm, loadAndWait, NativeSoundHost, type SoundFrom, type SoundHostApi, type SoundStatus } from './soundHost'
import { routedSoundHost } from './pageSound'
import { TabSoundFiles } from './tabSound'
import { restorable } from './tabKeep'
import { splitTags } from '../tags'
import { resampleBy, retuneShift } from '../play/tuner'
import { noteOf } from './analysis'
import { inNative } from '../../native/bridge'
import { defaultSoundSettings, errorMessage, type SoundSettings } from './types'

type Board = ReturnType<typeof useBoard>

/** how the tools reach the host, as the settings have it when they run */
export interface SoundAgent {
  host(): SoundHostApi
  /** the model picked in the settings, the one to load when the agent names none */
  selected(): SoundModelInfo | null
  /** a Hugging Face token is set (gated models need one) */
  hasToken(): boolean
  /** the agent loaded a model: the settings' pick follows it */
  onLoaded?(model: SoundModelInfo): void
  /** progress while a model downloads and loads */
  onStatus?(s: SoundStatus): void
}

const json = (v: unknown) => JSON.stringify(v)
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d

const describe = (m: SoundModelInfo) => ({
  model: m.id,
  label: m.label,
  good_for: m.strengths,
  max_seconds: m.maxSeconds,
  sample_rate: m.sampleRate,
  channels: m.channels === 2 ? 'stereo' : 'mono',
  default_steps: m.defaultSteps,
  ...(m.lyrics ? { sings: 'yes: pass lyrics to make_sound' } : {}),
})

/** a model by name for the agent (the settings' pick when none is named) */
function resolveModel(agent: SoundAgent, model: string | undefined): SoundModelInfo {
  if (!model) {
    const s = agent.selected()
    if (!s) throw new Error('no sound model is chosen: call sound_models, then load_sound_model with one')
    return s
  }
  const m = soundModelFrom(model)
  if (!m) throw new Error(`"${model}" isn't a sound model: give one of sound_models' ids, or the Hugging Face URL of a GGUF`)
  return hereForm(m)
}

/** a model the host names, as a catalog model (a custom one: the settings' pick, when it's that) */
function namedModel(agent: SoundAgent, id: string): SoundModelInfo | null {
  const sel = agent.selected()
  return hereForm(SOUND_MODELS.find((m) => m.id === id) ?? (sel?.id === id ? sel : null))
}

/** the model make_sound uses when none is named: the loaded one, else the one on its way (a reload, after a
 * stopped generation), else none */
function loadedModel(agent: SoundAgent, st: SoundStatus): SoundModelInfo | null {
  return st.loaded ? namedModel(agent, st.loaded.id) : st.task?.loads ? namedModel(agent, st.task.model) : null
}

async function ensureLoaded(agent: SoundAgent, m: SoundModelInfo, signal?: AbortSignal) {
  const host = agent.host()
  const st = await host.status()
  if (!st.available) throw new Error('this build of SSB has no sound model helper')
  if (st.loaded?.id === m.id && !st.task) return { switched: false, from: null as string | null }
  if (st.task?.kind === 'generate') throw new Error('the sound model is busy generating; try again when it is done')
  await loadAndWait(host, m, agent.onStatus, signal)
  agent.onLoaded?.(m)
  return { switched: true, from: st.loaded?.id ?? null }
}

/** What make_sound (and the VCO wave prompt) asks of a sound model. */
export interface MakeSoundInput {
  prompt: string
  negative_prompt?: string
  seconds?: number
  model?: string
  steps?: number
  guidance?: number
  seed?: number
  name?: string
  tags?: string
  root_note?: number
  /** words to sing (a model that sings: ACE-Step) */
  lyrics?: string
  /**
   * TUNE's AUTO: the clip retuned onto this note as it arrives -- `exact`: that very note, octave and all (the note the
   * VCO plays its clip at: middle C then plays middle C); else its letter at the clip's nearest octave (null: the
   * nearest semitone) -- lib/play/tuner.ts
   */
  tune?: { to: number | null; exact?: boolean }
  /** made from a clip, not only words (soundHost canGrowFrom: Stable Audio 3 Small Music) */
  from?: SoundFrom
}

/** A clip a sound model made, on the board as a sound. */
export interface MadeSound {
  snd: Sound
  name: string
  seconds: number
  stereo: boolean
  pitch: ReturnType<typeof clipPitch>
  rootNote: number
  fine: number
  model: SoundModelInfo
  switched: boolean
  seed: number
  elapsed: number
  notes: string[]
  /** semitones AUTO moved it by (0: not retuned) */
  retuned: number
  /** its ROOT and FINE come from the pitch found in it (a held note, or one AUTO tuned it to) */
  tuned: boolean
}

/**
 * One clip from a caption onto the board: the model loaded (or the one named), the clip generated, trimmed, faded and
 * normalised, tuned from a steady pitch, added as a sound tagged "generated" and the model's tag.  `requireDownloaded`
 * refuses a model that would have to download first (the VCO wave prompt never starts gigabytes; the VCO's ☰ menu does).
 */
export async function makeSound(
  board: Board, agent: SoundAgent, input: MakeSoundInput, signal?: AbortSignal, opts: { requireDownloaded?: boolean } = {},
): Promise<MadeSound> {
  const host = agent.host()
  const st = await host.status()
  const m = input.model ? resolveModel(agent, input.model) : (loadedModel(agent, st) ?? resolveModel(agent, undefined))
  if (opts.requireDownloaded && st.available && st.loaded?.id !== m.id && !(st.task?.loads && st.task.model === m.id)) {
    const [c] = await host.check([m])
    // (in a browser tab, one the user had that the browser cleared comes back by itself: waited for, not refused)
    const back = !inNative() && m.page && restorable(hereForm(m), boardTags(board))
    if (!c?.downloaded && !back) throw new Error(`${m.label} isn't downloaded yet: download it in the VCO's ☰ menu`)
  }
  const { switched } = await ensureLoaded(agent, m, signal)
  const seconds = Math.min(input.seconds ?? 5, m.maxSeconds)
  // a continuation can come back silent (the model hearing the clip's end as the piece's): tried again, another seed,
  // up to twice, before it's given up on
  const tries = input.from?.mode === 'continue' ? 3 : 1
  let clip!: Awaited<ReturnType<typeof generateWithStop>>
  let shaped!: Awaited<ReturnType<typeof clipAsync>>
  for (let k = 0; k < tries; k++) {
    const seed = k === 0 ? input.seed : Math.floor(Math.random() * 2 ** 31)
    clip = await generateWithStop(host, m, { prompt: input.prompt, negative_prompt: input.negative_prompt, seconds, steps: input.steps, guidance: input.guidance, seed, lyrics: input.lyrics, ...(input.from ? { from: input.from } : {}) }, signal)
    // read, trimmed, normalised and its pitch found in a worker (lib/analysis.ts): never a stalled frame
    shaped = await clipAsync(clip.wav, seconds + 0.5)
    if (shaped.ok || shaped.why !== 'silent') break
  }
  if (!shaped.ok && shaped.why === 'unreadable') throw new Error('the clip came back in a form that could not be read (not a PCM WAV)')
  if (!shaped.ok) throw new Error(input.from?.mode === 'continue' ? 'the continuation came back silent three times: the clip may end as if it were the piece\'s end' : 'the clip came back silent; try another caption or seed')
  // AUTO (the VCO TUNER's): onto the note chosen, the audio itself resampled -- a clip with no pitch is left as it is
  let channels = shaped.channels
  let p = shaped.pitch
  let retuned = 0
  if (input.tune && p) {
    // (exact: as far as it takes, three octaves at most -- a clip that far off is shifted as playing it would)
    const shift = input.tune.exact && input.tune.to !== null ? Math.max(-36, Math.min(36, input.tune.to - p.midi)) : retuneShift(p.midi, input.tune.to)
    if (Math.abs(shift) >= 0.01) {
      channels = resampleBy(channels, shift)
      retuned = shift
      const at = noteOf(p.hz * 2 ** (shift / 12))
      p = { ...p, midi: Math.round((p.midi + shift) * 100) / 100, hz: Math.round(p.hz * 2 ** (shift / 12) * 10) / 10, name: at.name, cents: at.cents }
    }
  }
  // (AUTO retuned it onto a note: that note is its ROOT, held steady or not)
  const tuned = input.root_note === undefined && (!!p?.steady || (!!input.tune && !!p))
  const rootNote = input.root_note ?? (tuned ? Math.round(p!.midi) : 60)
  const fine = tuned ? -p!.cents : 0
  const base = (input.name?.trim() || input.prompt.trim().replace(/[,.;:].*$/, '').slice(0, 28).trim() || 'CLIP').toUpperCase()
  const name = tuned ? `${base.replace(/\s*\b[A-G]#?-?\d\b/g, '').trim()} ${p!.name}`.trim() : base
  const tags = ['generated', m.tag, ...(input.tags ?? '').split(',').map((t) => t.trim().toLowerCase())].filter(Boolean)
  const snd = await board.addAgentSound(channels, shaped.rate, { name, tags, rootNote, fine })
  const notes: string[] = []
  if (shaped.peakDb < -30) notes.push(`it came back quiet (peak ${shaped.peakDb} dBFS) and was raised a lot: expect some noise`)
  if (shaped.seconds < seconds * 0.4 && seconds > 2) notes.push(`most of it was silence: ${round(shaped.seconds)} s of ${seconds} s kept`)
  return {
    snd, name, seconds: channels[0].length / shaped.rate, stereo: channels.length === 2, pitch: p, rootNote, fine, model: m, switched,
    seed: clip.seed, elapsed: clip.elapsed, notes, retuned, tuned,
  }
}

/** each board sound's tags (a clip a model made carries its tag and "generated") */
export const boardTags = (board: Board) => board.sounds.map((s) => splitTags(s.settings.tag ?? '').map((t) => t.toLowerCase()))

/** How long a VCO wave prompt asks for: a few seconds, room for a note's attack, body and tail. */
export const VCO_PROMPT_SECONDS = 4
/** a wave with words to sing: long enough to sing a line */
export const VCO_SUNG_SECONDS = 10

/**
 * The VCO wave prompt: the sound model picked in its ☰ menu makes a clip from the prompt, which lands on the board
 * as a sound and goes straight into patch slot `slot` (a patch starts when none is selected), replacing what was there.
 * The same pipeline as make_sound, without the conversation; it never starts a download.
 */
export async function promptSlotWave(
  board: Board, agent: SoundAgent, slot: number, prompt: string, signal?: AbortSignal,
  opts: { lyrics?: string; model?: string; negative?: string; seconds?: number; tune?: { to: number | null; exact?: boolean } } = {},
): Promise<MadeSound> {
  const text = prompt.trim()
  if (!text) throw new Error('say what the wave should be')
  // a sung wave gets room for its words (a line or two)
  const { lyrics, model, negative, tune } = opts
  const sung = !!lyrics?.trim()
  const made = await makeSound(
    board,
    agent,
    { prompt: text, seconds: sung ? Math.max(opts.seconds ?? 0, VCO_SUNG_SECONDS) : (opts.seconds ?? VCO_PROMPT_SECONDS), tags: 'vco', ...(model ? { model } : {}), ...(negative ? { negative_prompt: negative } : {}), ...(sung ? { lyrics } : {}), ...(tune ? { tune } : {}) },
    signal,
    { requireDownloaded: true },
  )
  // the VCO kept (its knobs as they were): only its audio, and the clip's own tuning when a pitch was found in it
  board.swapSlotSound(slot, made.snd.id, made.tuned ? { rootNote: made.rootNote, fine: made.fine } : undefined)
  return made
}

export function createSoundTools(board: Board, agent: SoundAgent): AgentTool[] {
  const resolve = (model: string | undefined) => resolveModel(agent, model)

  /** the question to ask before loading `m`, when that means a download (null: it's here, or already loaded) */
  async function downloadQuestion(m: SoundModelInfo): Promise<string | null> {
    try {
      const host = agent.host()
      const st = await host.status()
      if (st.loaded?.id === m.id) return null
      const [c] = await host.check([m])
      if (c?.downloaded) return null
      const size = c?.missing ? fmtBytes(c.missing) : downloadBytes(m) ? fmtBytes(downloadBytes(m)) : 'an unknown amount'
      const gated = m.gated && !agent.hasToken() ? ' It is gated: it needs its licence accepted on Hugging Face and a token (a VCO\'s ☰ menu, once the model is picked there).' : ''
      return `The agent wants to load the sound model ${m.label}: that downloads ${size} (once), and it takes about ${m.memoryGb} GB of memory while loaded. Download it?${gated}`
    } catch {
      return null // no host: run() says so
    }
  }


  return [
    {
      name: 'sound_models',
      description:
        "The sound models (text-to-audio generators SSB runs on the user's computer) you can brief with make_sound: which one is loaded, which are downloaded, what each is good for. Call it before the first make_sound of a conversation, or to choose between models.",
      schema: { type: 'object', properties: {}, additionalProperties: false },
      run: async (): Promise<ToolReply> => {
        const host = agent.host()
        const selected = agent.selected()
        // (a browser tab: only the ones that run there)
        const models = [...SOUND_MODELS, ...(selected?.custom ? [selected] : [])].filter(canRunHere).map((m) => hereForm(m))
        let st: SoundStatus
        try {
          st = await host.status()
        } catch (e) {
          return { text: json({ available: false, error: errorMessage(e), models: models.map(describe) }) }
        }
        const checks = await host.check(models).catch(() => [])
        return {
          text: json({
            available: st.available,
            busy: st.task ? `${st.task.kind} ${st.task.model}` : null,
            loaded: st.loaded ? { model: st.loaded.id, label: st.loaded.label } : null,
            ...(st.error && st.error.message !== 'cancelled' ? { last_error: st.error } : {}),
            models: models.map((m) => {
              const c = checks.find((x) => x.id === m.id)
              return {
                ...describe(m),
                loaded: st.loaded?.id === m.id,
                selected_in_settings: m.id === selected?.id,
                downloaded: c?.downloaded ?? null,
                ...(c && !c.downloaded ? { download: c.missing ? fmtBytes(c.missing) : 'size unknown' } : {}),
                ...(m.gated ? { gated: agent.hasToken() ? 'yes (a token is set)' : 'yes: needs its licence accepted and a Hugging Face token in a VCO\'s ☰ menu' } : {}),
              }
            }),
          }),
        }
      },
    },
    {
      name: 'load_sound_model',
      description:
        'Load a sound model (SSB holds one at a time: loading another unloads the one there). A model not yet downloaded is downloaded first, which the user is asked to approve (GB). Loading from disk takes seconds; a download, minutes. make_sound with "model" does this for you; use this to switch ahead of time.',
      schema: {
        type: 'object',
        properties: { model: { type: 'string', description: 'a model id from sound_models (e.g. "moss-soundeffect-v2-q8", "stable-audio-3-small-music-q8")' } },
        required: ['model'],
        additionalProperties: false,
      },
      confirm: async (input: { model: string }) => {
        const m = soundModelFrom(input.model)
        return m ? downloadQuestion(m) : null
      },
      run: async (input: { model: string }, signal?: AbortSignal): Promise<ToolReply> => {
        const m = resolve(input.model)
        const started = Date.now()
        const r = await ensureLoaded(agent, m, signal)
        return {
          text: json({
            loaded: m.id,
            ...(r.switched ? { unloaded: r.from, took_seconds: round((Date.now() - started) / 1000, 1) } : { note: 'it was already loaded' }),
            ...describe(m),
          }),
        }
      },
    },
    {
      name: 'unload_sound_model',
      description: 'Unload the sound model, freeing its memory (when the user asks, or before heavy work of theirs).',
      schema: { type: 'object', properties: {}, additionalProperties: false },
      run: async (): Promise<ToolReply> => {
        const host = agent.host()
        const before = (await host.status()).loaded?.id ?? null
        await host.unload()
        return { text: json({ unloaded: before }) }
      },
    },
    {
      name: 'make_sound',
      description:
        "Brief the loaded sound model (a text-to-audio model on the user's computer) to generate one clip from a caption; it lands on the board as a new sample sound (tagged \"ai\" and the model) you can play, render and put in patch slots. Sound effects, foley, ambiences, textures; with the Stable Audio models also drum loops, one-shots, instrument notes and musical phrases. The clip is trimmed, faded and normalised (-1 dBFS); a clip that holds a steady pitch gets it as its rootNote (and fine) so it plays in tune from the keys. Answers its \"sound\" reference, length, pitch, seed and the model.",
      schema: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description:
              'the caption: what is heard, concretely, as a sound designer would label the file ("a heavy steel door slams shut in a large concrete hall, long reverb tail"; "120 BPM boom bap drum loop, dusty vinyl, swung hats"; "single plucked kalimba note, C4, dry, close mic"). For a note to play from the keys, ask for one sustained note at a named pitch',
          },
          negative_prompt: { type: 'string', description: 'what to steer away from (e.g. "music, speech, low quality, distortion")' },
          seconds: { type: 'number', minimum: 0.5, maximum: 60, description: 'how long to generate (default 5; each model has its max_seconds). Silence after it is trimmed' },
          model: { type: 'string', description: 'which sound model (an id from sound_models); default the loaded one. Another loads first (a download asks the user)' },
          steps: { type: 'integer', minimum: 1, maximum: 250, description: "diffusion steps: more is slower and cleaner (default: the model's default_steps). Fewer for a quick sketch" },
          guidance: { type: 'number', minimum: 1, maximum: 15, description: "how literally to follow the caption (default: the model's own)" },
          seed: { type: 'integer', minimum: 0, description: 'repeat a clip exactly (its seed is in the answer); default random' },
          name: { type: 'string', description: 'the sound\'s name, UPPER CASE (e.g. "STEEL DOOR SLAM"); a clip that holds a note gets the note added' },
          tags: { type: 'string', description: 'comma separated (e.g. "sfx, impact, metal")' },
          root_note: { type: 'integer', minimum: 0, maximum: 127, description: 'the MIDI note it sounds at, when you know better than the detection (default: the detected steady pitch, else 60)' },
          lyrics: {
            type: 'string',
            description:
              'words to sing, for a model that sings (ACE-Step 1.5 Turbo; others ignore them): lines, optionally under [verse] / [chorus]; "[instrumental]" for none. Wordless singing: write the sounds ("ooh, aah, mmm"). Allow about 3 s a short line in seconds',
          },
        },
        required: ['prompt'],
        additionalProperties: false,
      },
      confirm: async (input: { model?: string }) => {
        try {
          const st = await agent.host().status()
          const m = input.model ? soundModelFrom(input.model) : (loadedModel(agent, st) ?? agent.selected())
          return m ? downloadQuestion(m) : null
        } catch {
          return null
        }
      },
      run: async (
        input: MakeSoundInput,
        signal?: AbortSignal,
      ): Promise<ToolReply> => {
        const made = await makeSound(board, agent, input, signal)
        const { snd, name, rootNote, fine, pitch: p, notes, model: m } = made
        return {
          text: json({
            sound: board.soundRef(snd.id)?.ref ?? snd.id,
            name,
            seconds: round(made.seconds),
            channels: made.stereo ? 'stereo' : 'mono',
            pitch: p ? { note: p.name, cents: p.cents, hz: p.hz, steady: p.steady, voiced_share: p.voiced } : 'none: unpitched (noise, impact, texture)',
            rootNote,
            fine,
            model: m.id,
            ...(made.switched ? { loaded_model_first: true } : {}),
            seed: made.seed,
            generated_in_seconds: made.elapsed,
            ...(notes.length ? { notes } : {}),
          }),
          soundId: snd.id,
        }
      },
    },
  ]
}

/** the sound agent over settings read when each tool runs (the dialog's live settings, or the stored ones for MCP) */
let shared: SoundHostApi | null = null
let sharedToken: () => string = () => ''
/** the page's one sound host (its token: the latest settings asking for it) */
function sharedSoundHost(token: () => string): SoundHostApi {
  sharedToken = token
  // (a browser tab has no helper: the page fetches a page model's files itself, and runs nothing else)
  return (shared ??= routedSoundHost(inNative() ? new NativeSoundHost(() => sharedToken()) : new TabSoundFiles()))
}

export function soundAgentFrom(settings: () => SoundSettings | null | undefined, hooks: Pick<SoundAgent, 'onLoaded' | 'onStatus'> = {}, host?: SoundHostApi): SoundAgent {
  const s = () => ({ ...defaultSoundSettings(), ...(settings() ?? {}) })
  // (MusicGen, which audio.cpp hasn't, runs in the page: routed there, the rest to the app's helper) -- one host for
  // the page, shared by the AI settings, the VCO prompts, the gardens and the MCP server: one model loaded, as one knows it
  const native = host ?? sharedSoundHost(() => s().hfToken)
  return {
    host: () => native,
    // (as it runs here: in a browser tab, a model's browser form)
    selected: () => hereForm([soundModelFrom(s().model), soundModelFrom(DEFAULT_SOUND_MODEL), soundModelFrom(TAB_SOUND_MODEL)].find(canRunHere) ?? null),
    hasToken: () => !!s().hfToken,
    ...hooks,
  }
}

/** the same from the AI settings as stored: for the MCP server, which answers without the dialog's store */
export function storedSoundAgent(): SoundAgent {
  return soundAgentFrom(() => {
    try {
      return (JSON.parse(localStorage.getItem('ssb:ai:settings') ?? 'null') as { current?: { sound?: SoundSettings } } | null)?.current?.sound
    } catch {
      return null
    }
  })
}
