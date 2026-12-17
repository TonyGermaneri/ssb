import pad from '../../assets/voyage/pad.wav'
import bass from '../../assets/voyage/bass.wav'
import bells from '../../assets/voyage/bells.wav'
import { grainFreqMin } from '../../audio/grainMath'
import { defaultSettings, type Sound } from '../../types'
import type { FactoryPatch } from '../factory'
import { defaultGarden, PAD_GROWTH_PADS, type Garden, type RingKind } from '../garden/garden'

/** Stereo at 44.1 kHz. Rendered with Stable Audio 3 Small Music
 * Q8, eight steps, guidance 1. The first notes also work without a model. */
const MODEL = 'stable-audio-3-small-music-q8'
export interface PromptedWave {
  id: string
  url: string
  name: string
  prompt: string
  seed: number
  clipSeconds: number
  offset: number
  words: Partial<Record<RingKind, string[]>>
  loops: number
  fade: number
}

const waves: PromptedWave[] = [
  {
    id: 'voyage-pad', url: pad, name: 'WARM ORBIT',
    prompt: 'slowly evolving warm analog synth pad, C major, lush, cinematic, wide stereo',
    seed: 1986, clipSeconds: 4, offset: 1, loops: 4, fade: 2.5,
    words: {
      adjective: ['warm', 'lush', 'slowly evolving', 'dreamy', 'golden', 'velvet'],
      noun: ['analog synth pad', 'string pad', 'choir pad', 'glass pad', 'tape strings'],
      verb: ['swelling', 'breathing', 'blooming', 'drifting'],
      texture: ['in C major', 'wide stereo', 'soft chorus', 'reverb wash'],
    },
  },
  {
    id: 'voyage-bass-8s', url: bass, name: 'DEEP PULSE',
    prompt: 'deep pulsing sub bass drone in C, soft and dark, slow tempo',
    seed: 1986, clipSeconds: 8, offset: 2, loops: 6, fade: 1.8,
    words: {
      adjective: ['deep', 'dark', 'pulsing', 'soft', 'warm'],
      noun: ['sub bass drone', 'analog bass', 'low cello', 'synth bass'],
      verb: ['pulsing', 'throbbing', 'rumbling', 'humming'],
      texture: ['in C', 'slow tempo', 'tape saturation', 'sub bass'],
    },
  },
  {
    id: 'voyage-bells-12s', url: bells, name: 'CRYSTAL BELLS',
    prompt: 'shimmering crystalline bells and soft arpeggio in C major, airy, spacious, long decay',
    seed: 2030, clipSeconds: 12, offset: 3, loops: 5, fade: 3.2,
    words: {
      adjective: ['shimmering', 'crystalline', 'airy', 'bright', 'glassy'],
      noun: ['bells', 'arpeggio', 'music box', 'celesta', 'glass marimba'],
      verb: ['chiming', 'sparkling', 'twinkling', 'cascading'],
      texture: ['in C major', 'long decay', 'spacious', 'reverb wash'],
    },
  },
]
export const VOYAGE_PATCH: FactoryPatch = {
  id: 'voyage',
  name: 'VOYAGE',
  tag: 'factory, voyage, drone, grow, grain, loop, ambient, pad',
  mpe: [
    { surface: 'press', dest: 'volume', amount: 0.18 },
    { surface: 'slide', dest: 'reverbMix', amount: 0.15 },
  ],
  slots: waves.map((wave, i) => ({
    wave,
    settings: {
      grain: true, repeat: 0, grainPos: 0, grainSync: false, grainAmp: 0,
      // The bottom-right corner plays one full clip with no silent interval.
      grainFreq: grainFreqMin(wave.clipSeconds), grainLength: 1,
      volume: [0.86, 0.46, 0.48][i], attack: 0.12, release: 1.4,
      reverbMix: [0.18, 0.04, 0.28][i], reverbSize: 4, reverbDecay: 4,
    },
  })),
}

/** Stable IDs let a restored layer find the same wave even after a sample was deleted. */
export function promptedSound(wave: PromptedWave): Sound {
  const settings = defaultSettings(wave.name)
  settings.tag = 'factory, voyage, ai, generated, stable-audio, vco'
  return { id: wave.id, audioId: wave.id, fileName: `${wave.id}.wav`, settings }
}

export function promptedGarden(wave: PromptedWave, slot: number): Garden {
  const g = defaultGarden()
  g.on = true
  g.subject = wave.prompt
  g.clipSeconds = wave.clipSeconds
  g.offset = wave.offset
  g.pads.pads = PAD_GROWTH_PADS.filter(pad => pad !== 'grain')
  g.loops = wave.loops
  g.fade = wave.fade
  for (const ring of g.rings) {
    const words = wave.words[ring.kind]
    if (words) ring.words = [...words]
  }
  const take = { soundId: wave.id, prompt: wave.prompt, step: 0, at: Date.now() }
  g.history.push({ ...take, saved: true })
  g.saved.push({ ...take, slot, seed: wave.seed, model: MODEL })
  return g
}
