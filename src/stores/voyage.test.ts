import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultMaster, headerOf } from '../types'
import { readPcmWav } from '../lib/ai/audio'
import { grainPoint } from '../lib/play/pads'
import { useBoard } from './board'
import { useGarden } from './garden'
import { activeVoices, buffers } from '../audio/engine'

const db = vi.hoisted(() => new Map<string, unknown>())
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
    const { layer, garden } = slot!
    const sound = board.byId(layer.soundId)!
    const blob = db.get('ssb:audio:' + sound.audioId) as Blob
    const pcm = readPcmWav(await blob.arrayBuffer())!
    expect(pcm.rate).toBe(44100)
    expect(pcm.channels).toHaveLength(2)
    for (const samples of pcm.channels) {
      expect(samples).toHaveLength(4 * pcm.rate)
      expect(samples.some((s) => Math.abs(s) > 0.1)).toBe(true)
    }
    expect(slot!.audible).toBe(true)
    expect(layer.settings).toMatchObject({ grain: true, grainPos: 0, grainAmp: 0, grainSync: false, repeat: 0 })
    expect(grainPoint(layer.settings, pcm.channels[0].length / pcm.rate)).toEqual({ x: 1, y: 0 })
    expect(garden?.on).toBe(true)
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
  expect(board.master.factoryVersion).toBe(8)
  expect(board.master.play).toBe(false)
  await vi.advanceTimersByTimeAsync(350)
  buffers.clear()
  setActivePinia(createPinia())
  const reopened = useBoard()
  await reopened.load()
  expect(reopened.patches.map((p) => p.id)).toEqual(board.patches.map((p) => p.id))
  expect(reopened.sounds).toHaveLength(3)
  for (const x of reopened.patches[1].slots) {
    expect(x?.garden?.on).toBe(true)
    expect(buffers.get(reopened.byId(x!.layer.soundId)!.audioId)?.duration).toBe(4)
  }
})

it('waits for a note, then prepares the next three takes locally when the model is absent', async () => {
  const board = useBoard()
  await board.load()
  const garden = useGarden()
  garden.tick()
  expect(garden.making).toBeNull()
  const slots = board.selectedPatch!.slots
  activeVoices.value = slots.map((slot) => ({ soundId: slot!.layer.id, voice: { cycle: 4 } })) as typeof activeVoices.value
  await vi.advanceTimersByTimeAsync(900)
  for (const i of [0, 1, 2]) {
    const run = garden.runFor(i)!
    expect(run.status, run.note).toBe('ready')
    expect(run.next?.model).toBe('sketch')
    expect(slots[i]?.layer.soundId).toBe(slots[i]?.garden?.saved[0]?.soundId)
  }
})
