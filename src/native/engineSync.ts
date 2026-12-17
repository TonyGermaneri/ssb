/**
 * Keeps the plugin's native engine (native/engine) playing what the page shows.
 *
 * In the AU / VST3 the page is the editor and the engine makes the sound, so the engine needs,
 * and keeps up to date:
 * - the sounds it may be asked to play: what the keyboard plays, the pads MIDI notes reach, and
 *   what was clicked lately, each with the VCOs it layers -- not the whole library, whose thousands
 *   of AKWF waves would make every sync, and the DAW session, megabytes. Settings, SFZ zones, VCO
 *   links (`ssbSync` sounds, only the ones whose JSON changed); a click on a sound the engine
 *   hasn't got waits for it to arrive (the board's engine gate);
 * - the performance: master volume / FX / mod matrix, keyboard mode, what the keyboard plays, which
 *   pads answer which MIDI notes (`ssbSync` meta);
 * - the audio itself, decoded, once per sample (`ssbAudio`) -- the engine keeps a disk cache, so
 *   it only asks for what it has never had.
 *
 * The engine plays host MIDI on its own (with or without this page open); clicks and the
 * computer keyboard reach it as commands from the board (`ssbCommand`).
 */
import { sendPcm } from '../lib/pcmTransfer'
import { instantStitches, voyageFades } from '../lib/voyage/stitch'
import { computed, effectScope, watch, type ComputedRef, type EffectScope } from 'vue'
import type { useBoard } from '../stores/board'
import * as engine from '../audio/engine'
import { divisionBeats, soundAudioIds, type ModMatrix, type Sound } from '../types'
import { callNative, onNative } from './bridge'

type Board = ReturnType<typeof useBoard>

/** the longest a change waits before it is sent (about a frame) */
const SYNC_EVERY_MS = 16

const matrix = (m: ModMatrix) => ({
  lfo1: { ...m.lfo1, divisionBeats: divisionBeats(m.lfo1.division) },
  lfo2: { ...m.lfo2, divisionBeats: divisionBeats(m.lfo2.division) },
  routes: m.routes,
})

/** zones rarely change and can be big (thousands of SFZ regions): serialised once per array */
const zoneJson = new WeakMap<object, unknown>()

const withMpe = <M extends { routes: unknown[] }>(mod: M, extra: unknown[]): M => (extra.length ? { ...mod, routes: [...mod.routes, ...extra] } : mod)

function soundJson(board: Board, sound: Sound) {
  const { mod, ...rest } = sound.settings
  let zones: unknown
  if (sound.zones?.length) {
    zones = zoneJson.get(sound.zones)
    if (zones === undefined) zoneJson.set(sound.zones, (zones = JSON.parse(JSON.stringify(sound.zones))))
  }
  const main = board.tunedSlots(sound)?.find((x) => x?.layer.id === sound.id)
  // the rack's mute / solo (board.layerHeard): a VCO it silences is sent as MOD only (its link) and at no volume (as a
  // main voice, which has no link), so it goes on feeding the matrix -- its tap is taken before the volume
  const heard = board.layerHeard(sound.id)
  return {
    id: sound.id,
    audioId: sound.audioId,
    // a patch's MPE bindings join the layer's routes while MPE is on (board.mpeRoutesFor; none otherwise)
    s: { ...rest, volume: heard ? rest.volume : 0, mod: matrix(withMpe(mod, board.mpeRoutesFor(sound.id))) },
    zones,
    ccDefaults: sound.ccDefaults,
    links: board.vcoLinks(sound).map(({ index, osc, slot }) => ({
      index,
      soundId: osc.id,
      level: slot.level,
      audible: slot.audible && board.layerHeard(osc.id),
      track: slot.track,
      transpose: slot.transpose,
      fine: slot.fine,
      fixedNote: slot.fixedNote,
      tuning: slot.tuning,
      tuningDepth: slot.tuningDepth,
    })),
    // a patch's main voice is a slot too, without a link to carry its tuning
    tuning: main?.tuning ?? 'et',
    tuningDepth: main?.tuningDepth ?? 1,
    // the PROMPT GARDEN (stores/garden.ts): its VCO's new audio stitches into the sounding voices (Engine.cpp adopt)
    stitch: gardenStitch(board, sound.id),
  }
}

/** the crossfade a growing garden's VCO stitches its new clips in with (0: no garden) */
function gardenStitch(board: Board, layerId: string): number {
  const g = board.selectedPatch?.slots.find((x) => x?.layer.id === layerId)?.garden
  // (a take stepped to with ◀ ▶: at once, whether it grows or not)
  const instant = instantStitches.get(layerId)
  if (instant) return instant
  if (g?.on) return Math.max(0.005, g.fade)
  // VOYAGE: a caught rock's sound stitches in too (lib/voyage/stitch.ts)
  return voyageFades.get(layerId) ?? 0
}

/** how many clicked sounds the engine keeps besides the ones it always needs */
const RECENT = 24

/**
 * The sounds the engine may be asked to play: what the keyboard plays, the pads MIDI notes reach (pad mode), and
 * `extra` (sounds or patch layers clicked lately), each with the VCOs it layers.
 */
function engineSounds(board: Board, extra: Iterable<string>): Sound[] {
  const out = new Map<string, Sound>()
  const add = (s: Sound | null | undefined) => {
    if (!s || out.has(s.id)) return
    out.set(s.id, s)
    for (const { osc } of board.vcoLinks(s)) add(osc)
  }
  add(board.playable)
  if (!board.master.play) for (const id of board.noteFor.keys()) add(board.byId(id))
  for (const id of extra) add(board.resolveSound(id))
  return [...out.values()]
}

function metaJson(board: Board, ids: string[]) {
  const m = board.master
  const fx = m.fx
  const bpm = board.bpm
  return {
    volume: m.volume,
    muted: m.muted,
    mono: m.mono,
    hold: m.hold,
    play: m.play,
    mpe: m.mpe,
    glide: m.glide,
    mpeBendRange: m.mpeBendRange,
    bpm,
    // synced delays resolve against the host's tempo in the engine (the page may be closed)
    fx: {
      ...fx,
      delayTime: fx.delaySync ? Math.min(2.4, (divisionBeats(fx.delayDivision) * 60) / bpm) : fx.delayTime,
      delayBeats: divisionBeats(fx.delayDivision),
    },
    mod: matrix(m.mod),
    playable: board.playable?.id ?? null,
    padNotes: board.master.play ? [] : [...board.noteFor].map(([id, note]) => [note, id]),
    // (the engine's pads are the ones it has: choke groups act among those)
    pads: ids.filter((id) => board.byId(id)),
    ids,
  }
}


export function startEngineSync(board: Board) {
  const sent = new Map<string, string>()
  let sentMeta = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  /** sounds and patch layers clicked lately, newest last */
  const recent = new Set<string>()

  // samples go one at a time, in the order the engine asked; a click waits for its own
  const uploaded = new Set<string>()
  const uploads = new Map<string, Promise<void>>()
  let uploadChain: Promise<void> = Promise.resolve()
  function upload(missing: string[]) {
    for (const id of missing) {
      if (uploaded.has(id) || uploads.has(id)) continue
      const done = (uploadChain = uploadChain
        .then(async () => {
          const buffer = engine.getBuffer(id)
          if (!buffer) return
          // the engine plays exactly what the page decoded: planar float32, in chunks (lib/pcmTransfer.ts), so the
          // host's message thread never takes a whole sample at once
          await sendPcm(callNative, id, buffer)
          uploaded.add(id)
        })
        .catch((e) => console.warn('engine upload failed', id, e))
        .finally(() => uploads.delete(id)))
      uploads.set(id, done)
    }
  }

  /**
   * Each sound's JSON, cached by Vue until something it reads changes: a knob turned while syncing at frame
   * rate re-serialises the one sound it belongs to, not every sound the engine has.
   */
  const texts = new Map<Sound, { text: ComputedRef<string>; scope: EffectScope }>()
  function textOf(s: Sound): string {
    let hit = texts.get(s)
    if (!hit) {
      const scope = effectScope(true)
      const text = scope.run(() => computed(() => JSON.stringify(soundJson(board, s))))!
      texts.set(s, (hit = { text, scope }))
    }
    return hit.text.value
  }

  async function sync() {
    const sounds = engineSounds(board, [...board.pressed, ...recent])
    const changed: string[] = []
    const ids: string[] = []
    for (const s of sounds) {
      ids.push(s.id)
      const text = textOf(s)
      if (sent.get(s.id) !== text) {
        sent.set(s.id, text)
        changed.push(text)
      }
    }
    const live = new Set(ids)
    for (const id of [...sent.keys()]) if (!live.has(id)) sent.delete(id)
    const present = new Set(sounds)
    for (const [s, hit] of texts)
      if (!present.has(s)) {
        hit.scope.stop()
        texts.delete(s)
      }
    const metaText = JSON.stringify(metaJson(board, ids))
    if (!changed.length && metaText === sentMeta) return
    sentMeta = metaText
    const missing = await callNative<string[]>('ssbSync', `{"sounds":[${changed.join(',')}],"meta":${metaText}}`)
    if (missing?.length) upload(missing)
  }

  /**
   * Throttled, not debounced: the first change goes out on the next frame and a knob being turned keeps
   * streaming (one sync per ~frame, never two at once), so the engine follows the knob as it moves. A
   * debounce here held every change back until the knob had been still for a moment.
   */
  let running: Promise<void> = Promise.resolve()
  let queued = false
  const kick = () => {
    clearTimeout(timer)
    timer = undefined
    if (queued) return running
    queued = true
    running = running
      .then(() => {
        queued = false
        return sync()
      })
      .catch((e) => console.warn('engine sync failed', e))
    return running
  }
  const schedule = () => {
    timer ??= setTimeout(() => void kick(), SYNC_EVERY_MS)
  }

  /** Before a command reaches the engine: the sound it names is there (with its audio), and no sync is pending. */
  board.setEngineGate(async (id) => {
    if (id) {
      recent.delete(id)
      recent.add(id)
      while (recent.size > RECENT) recent.delete(recent.values().next().value!)
    }
    if (timer !== undefined || queued || (id && !sent.has(id))) await kick()
    const s = id ? board.resolveSound(id) : undefined
    if (s) await Promise.all([...board.vcoLinks(s).map((l) => l.osc), s].flatMap(soundAudioIds).map((a) => uploads.get(a)))
  })

  // anything that changes what a note sounds like, or which note plays what: a write to any sound or patch
  // (board.changes, and a pad's LFO: board.modulations), the header, the tempo, what the keyboard plays, which pads MIDI notes reach
  watch(
    () => [board.changes, board.modulations, board.master, board.bpm, board.playable?.id, board.noteFor],
    schedule,
    { deep: true, immediate: true },
  )
  // samples decode after the board loads: once it has, send what the engine lacks
  watch(() => board.loaded, (loaded) => loaded && schedule(), { immediate: true })

  // the engine's levels drive the VU meter; its voices light the pads and move the playheads
  type Meter = {
    l: number
    r: number
    list?: engine.ExternalVoice[]
    grains?: engine.ExternalGrain[]
    time?: number
    rate?: number
    host?: { bpm: number; ppq: number; playing: boolean }
    /** what each sounding sound's voices play (while a live view asks: engine.watchSound) */
    scopes?: Record<string, string>
  }
  onNative<Meter>('ssbMeter', ({ l, r, list, grains, time, rate, host, scopes }) => {
    if (scopes) engine.setExternalScopes(scopes, rate ?? 0)
    engine.setExternalLevels(l, r)
    // the DAW's clock: tempo (drives synced LFOs / delays and the display), position, transport
    board.tempo.host = host && host.bpm > 0 ? Math.round(host.bpm * 100) / 100 : 0
    board.tempo.hostPpq = host?.ppq ?? -1
    board.tempo.hostPlaying = !!host?.playing
    if (list && time !== undefined) engine.setExternalVoices(list, time, grains, rate)
  })
}
