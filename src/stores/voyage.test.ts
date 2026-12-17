import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultMaster, defaultSettings, headerOf, newSlot } from '../types'
import { readPcmWav } from '../lib/ai/audio'
import { defaultGarden, planNext } from '../lib/garden/garden'
import { PAD_IDS } from '../lib/play/padControl'
import { grainPoint } from '../lib/play/pads'
import { useBoard } from './board'
import { useGarden } from './garden'
import { activeVoices, buffers } from '../audio/engine'

const db = vi.hoisted(() => new Map<string, unknown>())
const durations = [4, 8, 12]
vi.mock('idb-keyval', () => ({
  get: async (k: string) => db.get(k),
  set: async (k: string, v: unknown) => void db.set(k, v),
  keys: async () => [...db.keys()],
  del: async (k: string) => db.delete(k),
}))
vi.mock('../lib/analysis', async () => ({
  peaksAsync: async () => new Float32Array(),
  sketchAsync: (await import('../lib/garden/sketch')).sketchClip,
}))
vi.mock('../lib/ai/store', () => ({
  useAi: () => ({
    settings: { sound: { model: '' } },
    pollSound: vi.fn(),
    soundHost: () => ({ check: async () => [{ downloaded: false }], status: async () => ({}) }),
  }),
}))
vi.mock('../audio/engine', async (importOriginal) => ({
  ...await importOriginal<typeof import('../audio/engine')>(),
  setMaster: vi.fn(), setGlobalFx: vi.fn(), setGlobalMatrix: vi.fn(), setTempo: vi.fn(),
  setMpeRoutes: vi.fn(), setMpeBendRange: vi.fn(), refreshVoices: vi.fn(), stopSound: vi.fn(), voiceTime: () => 0,
  decode: async (bytes: ArrayBuffer) => {
    const pcm = readPcmWav(bytes)!
    return { duration: pcm.channels[0].length / pcm.rate }
  },
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('localStorage', { getItem: () => null })
  buffers.clear()
  activeVoices.value = []
  vi.stubGlobal('fetch', async (url: string) => {
    const file = url.startsWith('akwf/') ? '../../public/' + url : '../assets/voyage/' + url.split('/').at(-1)
    return new Response(readFileSync(new URL(file, import.meta.url)))
  })
  setActivePinia(createPinia())
  db.clear()
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('starts a new board on three playable, growing Voyage samples with full-length continuous grains', async () => {
  const board = useBoard()
  await board.load()
  expect(board.selectedPatch?.factoryId).toBe('voyage')
  expect(board.patches).toHaveLength(128)
  expect((await board.ensureVoyage()).id).toBe(board.master.patchId)
  expect(board.master.play).toBe(true)
  expect(board.master.hold).toBe(false)
  const slots = board.selectedPatch!.slots
  expect(new Set(slots.map((x) => x!.layer.soundId)).size).toBe(3)
  for (const [i, slot] of slots.entries()) {
    const seconds = durations[i]
    const { layer, garden } = slot!
    const sound = board.byId(layer.soundId)!
    const blob = db.get('ssb:audio:' + sound.audioId) as Blob
    const pcm = readPcmWav(await blob.arrayBuffer())!
    expect(pcm.rate).toBe(44100)
    expect(pcm.channels).toHaveLength(2)
    for (const samples of pcm.channels) {
      expect(samples).toHaveLength(seconds * pcm.rate)
      expect(samples.some((s) => Math.abs(s) > 0.1)).toBe(true)
    }
    expect(slot!.audible).toBe(true)
    expect(layer.settings).toMatchObject({ grain: true, grainPos: 0, grainAmp: 0, grainSync: false, repeat: 0 })
    expect(grainPoint(layer.settings, pcm.channels[0].length / pcm.rate)).toEqual({ x: 1, y: 0 })
    expect(layer.settings.grainFreq).toBeCloseTo(1 / seconds, 8)
    expect(garden).toMatchObject({ on: true, clipSeconds: seconds, offset: i + 1 })
    expect(planNext(garden!, () => true)).toMatchObject({ kind: 'make', seconds })
    for (const pad of PAD_IDS) expect(useGarden().growsPad(i, pad)).toBe(pad !== 'grain')
    expect(garden?.subject).toBeTruthy()
    expect(garden?.saved[0]).toMatchObject({ slot: i, soundId: sound.id, prompt: garden?.subject, model: 'stable-audio-3-small-music-q8' })
    expect(garden?.history[0]).toMatchObject({ soundId: sound.id, saved: true, prompt: garden?.subject })
  }
  board.removeSounds([slots[0]!.layer.soundId])
  await board.installFactory()
  expect(board.byId(slots[0]!.layer.soundId)).toBeTruthy()
  expect(board.patches).toHaveLength(128)
  expect(board.sounds.filter((s) => s.id.startsWith('voyage-'))).toHaveLength(3)
})

it('adds just the new built-in on upgrade and preserves a user patch with the same name', async () => {
  const master = { ...defaultMaster(), factory: true, factoryVersion: 7, patchId: 'mine' }
  db.set('ssb:board', {
    version: 1, master, sounds: [],
    patches: [{ id: 'mine', name: 'VOYAGE', tag: 'patch', slots: [null, null, null], header: headerOf(master) }],
  })
  const board = useBoard()
  await board.load()
  expect(board.selectedPatch).toMatchObject({ id: 'mine', slots: [null, null, null] })
  expect(board.patches.map((p) => p.factoryId)).toEqual([undefined, 'voyage'])
  expect(board.sounds).toHaveLength(3)
  expect(board.master.factoryVersion).toBe(9)
  expect(board.master.play).toBe(false)
  await vi.advanceTimersByTimeAsync(350)
  buffers.clear()
  setActivePinia(createPinia())
  const reopened = useBoard()
  await reopened.load()
  expect(reopened.patches.map((p) => p.id)).toEqual(board.patches.map((p) => p.id))
  expect(reopened.sounds).toHaveLength(3)
  for (const [i, x] of reopened.patches[1].slots.entries()) {
    expect(x?.garden).toMatchObject({ on: true, clipSeconds: durations[i], offset: i + 1 })
    expect(buffers.get(reopened.byId(x!.layer.soundId)!.audioId)?.duration).toBe(durations[i])
  }
})

it('upgrades the factory Voyage in place without changing saved copies or their cached four-second clips', async () => {
  const master = { ...defaultMaster(), factory: true, factoryVersion: 8, patchId: 'original' }
  const oldIds = ['voyage-pad', 'voyage-bass', 'voyage-bells']
  const audio = new Blob([readFileSync(new URL('../assets/voyage/pad.wav', import.meta.url))])
  const sounds = oldIds.map(id => {
    db.set('ssb:audio:' + id, audio)
    return { id, audioId: id, fileName: id + '.wav', settings: defaultSettings(id) }
  })
  const slots = (prefix: string) => sounds.map(({ id, settings }) => ({
    ...newSlot({ id: prefix + id, soundId: id, settings }), garden: defaultGarden(),
  }))
  db.set('ssb:board', {
    version: 1, master, sounds, patches: [
      { id: 'original', name: 'VOYAGE', factoryId: 'voyage', slots: slots('v-'), header: headerOf(master) },
      { id: 'copy', name: 'VOYAGE', slots: slots('c-'), header: headerOf(master) },
    ],
  })
  const board = useBoard()
  await board.load()
  expect(board.master.factoryVersion).toBe(9)
  expect(board.selectedPatch?.id).toBe('original')
  expect(board.patches).toHaveLength(2)
  for (const [i, slot] of board.selectedPatch!.slots.entries()) {
    expect(slot!.layer.id).toBe('v-' + oldIds[i])
    expect(slot!.garden).toMatchObject({ clipSeconds: durations[i], offset: i + 1 })
    expect(slot!.garden!.pads.pads).toEqual(PAD_IDS.filter(id => id !== 'grain'))
    expect(buffers.get(board.byId(slot!.layer.soundId)!.audioId)?.duration).toBe(durations[i])
    const copy = board.patches[1].slots[i]!
    expect(copy.layer.soundId).toBe(oldIds[i])
    expect(copy.garden).toMatchObject({ clipSeconds: 4, offset: 0, pads: { pads: [] } })
    expect(buffers.get(board.byId(copy.layer.soundId)!.audioId)?.duration).toBe(4)
  }
})

it('waits for a note, then prepares the next three takes locally when the model is absent', async () => {
  const board = useBoard()
  await board.load()
  const garden = useGarden()
  garden.tick()
  expect(garden.making).toBeNull()
  const slots = board.selectedPatch!.slots
  activeVoices.value = slots.map((slot, i) => ({ soundId: slot!.layer.id, voice: { cycle: durations[i] } })) as typeof activeVoices.value
  await vi.advanceTimersByTimeAsync(900)
  for (const i of [0, 1, 2]) {
    const run = garden.runFor(i)!
    expect(run.status, run.note).toBe('ready')
    expect(run.offsetUsed).toBe(i + 1)
    expect(run.next?.model).toBe('sketch')
    expect(buffers.get(board.byId(run.next!.soundId)!.audioId)?.duration).toBe(durations[i])
    expect(slots[i]?.layer.soundId).toBe(slots[i]?.garden?.saved[0]?.soundId)
    garden.stitchNow(i)
    expect(run.padAt - performance.now()).toBeCloseTo((i + 1) * durations[i] * 1000)
    expect(grainPoint(slots[i]!.layer.settings, durations[i])).toEqual({ x: 1, y: 0 })
  }
})
