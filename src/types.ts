import { migrateGarden, type Garden } from './lib/garden/garden'
import type { PlayMode } from './lib/voyage/modes'
import {
  GRAIN_FREQ_FLOOR, GRAIN_FREQ_MAX, type AmpMode, type GrainMode, type SpraySign, type Symmetry,
} from './audio/grainMath'
import { SVF_TYPES, type SvfType } from './audio/svfMath'
import type { ScaleId } from './lib/play/scales'
/**
 * How a sound's display draws: live, what its voices play (a 1960s phosphor SCOPE, 90s spectrum BARS, an RX-style
 * SPECTRO) or the sample itself, flat or isometric (where clip and grain are dragged).
 */
export type WaveView = 'scope' | 'bars' | 'spectro' | '2d' | 'iso'
export const WAVE_VIEWS: { id: WaveView; label: string; title: string }[] = [
  { id: 'scope', label: 'SCOPE', title: 'A 1960s phosphor scope of what plays: the set\'s knobs set its bloom, contrast, trails and tint' },
  { id: 'bars', label: 'BARS', title: 'Spectrum bars of what plays' },
  { id: 'spectro', label: 'SPECTRO', title: 'A spectrogram of what plays: time to the left, pitch up, loudness as heat' },
  { id: '2d', label: '2D', title: 'The sample, flat: drag the clip, or the grain' },
  { id: 'iso', label: 'ISO', title: 'The sample, isometric: its stereo field in depth' },
]
/**
 * The ISO view's camera, degrees: an action RPG's (Hades'), the floor turned 45° and seen from 30° up, so its grid runs
 * 2:1 across the screen both ways. Dragging the view turns it (yaw) and tips it (pitch).
 */
export interface IsoView {
  yaw: number
  pitch: number
}
export const ISO_VIEW: IsoView = { yaw: 45, pitch: 30 }
export const ISO_PITCH = [8, 85] as const
/** the vintage scope's knobs, 0..1 (the TV's front panel) */
export interface ScopeKnobs {
  bloom: number
  contrast: number
  trails: number
  tint: number
}
export const defaultScopeKnobs = (): ScopeKnobs => ({ bloom: 0.55, contrast: 0.55, trails: 0.55, tint: 0.5 })

/** What pressing a pad does while that sound is already playing. */
export type TriggerMode = 'stack' | 'stop' | 'restart' | 'hold'

export const TRIGGER_MODES: TriggerMode[] = ['stop', 'restart', 'stack', 'hold']

export const TRIGGER_MODE_INFO: Record<TriggerMode, { label: string; icon: string; hint: string }> = {
  stop: { label: 'STOP', icon: 'mdi-stop', hint: 'Press again to stop (with release)' },
  restart: { label: 'RESTART', icon: 'mdi-restart', hint: 'Press again to restart from the top' },
  stack: { label: 'STACK', icon: 'mdi-layers-triple', hint: 'Press again to layer another copy' },
  hold: { label: 'HOLD', icon: 'mdi-gesture-tap-hold', hint: 'Plays only while held down' },
}

/** SSB's own (Web Audio's biquads), then Granulator III's (svfMath.ts: two state-variable stages, WIDTH apart) */
export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | SvfType
export const FILTER_TYPES: FilterType[] = ['lowpass', 'highpass', 'bandpass', ...SVF_TYPES]
export const FILTER_LABEL: Record<FilterType, string> = {
  lowpass: 'LP', highpass: 'HP', bandpass: 'BP',
  lp12: 'LP 12', lp24: 'LP 24', lphp: 'LP+HP', lpnotch: 'LP+NO', notch: 'NOTCH', notch2: 'NO+NO', hpnotch: 'HP+NO', hp12: 'HP 12', hp24: 'HP 24',
}

// ── modulation ─────────────────────────────────────────────────────────────
export type ModSource =
  | 'lfo1' | 'lfo2' | 'mod' | 'aftertouch' | 'velocity' | 'key' | 'random' | 'bend' | 'timbre' | 'fenv'
  | 'vco1' | 'vco2' | 'vco3'
export type ModDest =
  | 'pitch' | 'cutoff' | 'resonance' | 'volume' | 'pan' | 'grainPos' | 'grainSize' | 'grainSkew' | 'grainVar'
  | 'grainDetune' | 'grainScan' | 'lfo1Rate' | 'lfo1Amt' | 'lfo2Rate' | 'lfo2Amt' | 'delayMix' | 'reverbMix' | 'wtPos' | 'wtBlend'
export type LfoShape = 'sine' | 'triangle' | 'square' | 'sawtooth' | 'rampDown' | 'random' | 'smooth' | 'wander'
/** sources that swing both ways (-1..1); the rest are 0..1. A route's UNIPOLAR only changes these. */
export const BIPOLAR_SOURCES: ModSource[] = ['lfo1', 'lfo2', 'bend', 'random', 'vco1', 'vco2', 'vco3']

export const MOD_SOURCES: { id: ModSource; label: string }[] = [
  { id: 'lfo1', label: 'LFO 1' },
  { id: 'lfo2', label: 'LFO 2' },
  { id: 'mod', label: 'MOD WHEEL' },
  { id: 'aftertouch', label: 'AFTERTOUCH' },
  { id: 'velocity', label: 'VELOCITY' },
  { id: 'key', label: 'KEY' }, // octaves from the pad's ROOT
  { id: 'random', label: 'RANDOM' }, // -1..1, drawn for each note
  { id: 'bend', label: 'PITCH BEND' },
  { id: 'timbre', label: 'TIMBRE (CC74)' },
  { id: 'fenv', label: 'FILTER ENV' }, // the filter's ADSR, 0..1 (Granulator III's second envelope)
  { id: 'vco1', label: 'VCO 1' },
  { id: 'vco2', label: 'VCO 2' },
  { id: 'vco3', label: 'VCO 3' },
]
export const VCO_SOURCES = ['vco1', 'vco2', 'vco3'] as const

/**
 * How a VCO is tuned: equal temperament, or adaptive just intonation following the chord (audio/adaptiveTuning.ts).
 * eased: 5-limit, pure until intervals conflict · strict: 5-limit, pure whatever it takes ·
 * septimal: strict, with natural sevenths (7-limit) · tonal: 5-limit, purest near the music's harmonic centre.
 */
export const TUNING_MODES = ['et', 'eased', 'strict', 'septimal', 'tonal'] as const
export type TuningMode = (typeof TUNING_MODES)[number]

/**
 * Another pad layered onto this one as an oscillator: played with every note of this pad, heard (MIX) and/or used
 * as an audio-rate mod source (VCO 1–3 in the matrix).
 */
export interface VcoSlot {
  soundId: string | null
  level: number // 0..1.5 mix level
  audible: boolean // false = mod only
  track: boolean // follow the played key; false = play fixedNote
  transpose: number // semitones
  fine: number // cents
  fixedNote: number // MIDI note when not tracking
  tuning: TuningMode
  tuningDepth: number // 0..1: equal temperament .. the full tuning
}
export const defaultVco = (): VcoSlot => ({
  soundId: null,
  level: 1,
  audible: true,
  track: true,
  transpose: 0,
  fine: 0,
  fixedNote: 60,
  tuning: 'et',
  tuningDepth: 1,
})
export const MAX_VCOS = 3

/**
 * scale: destination units at amount ±1.
 * audio: wired as an AudioParam connection (otherwise read when each grain starts).
 * pad: only in a pad's matrix (the pad's own LFOs; the global ones are shared by every voice).
 */
export const MOD_DESTS: Record<ModDest, { label: string; scale: number; unit: string; audio: boolean; pad?: boolean }> = {
  pitch: { label: 'PITCH', scale: 12, unit: 'st', audio: true },
  cutoff: { label: 'CUTOFF', scale: 5, unit: 'oct', audio: true },
  resonance: { label: 'RESONANCE', scale: 10, unit: 'Q', audio: true },
  volume: { label: 'VOLUME', scale: 1, unit: '', audio: true },
  pan: { label: 'PAN', scale: 1, unit: '', audio: true },
  grainPos: { label: 'GRAIN POS', scale: 0.5, unit: '', audio: false },
  grainSize: { label: 'GRAIN', scale: 24, unit: 'st', audio: false }, // the grain rate, like Granulator II's Grain<LFO
  // Granulator III's SHAPE, VARIATION and SPREAD targets: read as each grain starts
  grainSkew: { label: 'SKEW / XFADE', scale: 0.5, unit: '', audio: false },
  grainVar: { label: 'VARIATION', scale: 1, unit: '', audio: false },
  grainDetune: { label: 'DETUNE', scale: 12, unit: 'st', audio: false },
  grainScan: { label: 'SCAN SPEED', scale: 2, unit: '', audio: false }, // × (1 + x): ±200 %, backwards below -100 %
  // the pad's LFOs: RATE in semitones of their frequency (Granulator III's ±36), AMT added to their AMOUNT
  lfo1Rate: { label: 'LFO 1 RATE', scale: 36, unit: 'st', audio: true, pad: true },
  lfo1Amt: { label: 'LFO 1 AMOUNT', scale: 1, unit: '', audio: true, pad: true },
  lfo2Rate: { label: 'LFO 2 RATE', scale: 36, unit: 'st', audio: true, pad: true },
  lfo2Amt: { label: 'LFO 2 AMOUNT', scale: 1, unit: '', audio: true, pad: true },
  delayMix: { label: 'DELAY MIX', scale: 1, unit: '', audio: true },
  reverbMix: { label: 'REVERB MIX', scale: 1, unit: '', audio: true },
  // a wavetable's position (WT + BLEND), as a share of the table: ±1 sweeps all of it, wrapping round (audio/wavetable.ts)
  wtPos: { label: 'WT POS', scale: 1, unit: '', audio: true },
  // added to WT BLEND (0..1, held there): how far into the next wave
  wtBlend: { label: 'WT BLEND', scale: 1, unit: '', audio: true },
}
export const MOD_DEST_IDS = Object.keys(MOD_DESTS) as ModDest[]
export const LFO_SHAPES: LfoShape[] = ['sine', 'triangle', 'square', 'sawtooth', 'rampDown', 'random', 'smooth', 'wander']

/** Tempo divisions for synced LFOs / delay, in beats (quarter notes). */
export const DIVISIONS: { id: string; beats: number }[] = [
  { id: '4 BAR', beats: 16 },
  { id: '2 BAR', beats: 8 },
  { id: '1/1', beats: 4 },
  { id: '1/2', beats: 2 },
  { id: '1/2T', beats: 4 / 3 },
  { id: '1/4.', beats: 1.5 },
  { id: '1/4', beats: 1 },
  { id: '1/4T', beats: 2 / 3 },
  { id: '1/8.', beats: 0.75 },
  { id: '1/8', beats: 0.5 },
  { id: '1/8T', beats: 1 / 3 },
  { id: '1/16.', beats: 0.375 },
  { id: '1/16', beats: 0.25 },
  { id: '1/16T', beats: 1 / 6 },
  { id: '1/32', beats: 0.125 },
]
export const divisionBeats = (id: string) => DIVISIONS.find((d) => d.id === id)?.beats ?? 1

export interface Lfo {
  shape: LfoShape
  rate: number // Hz, when not synced
  sync: boolean
  division: string // DIVISIONS id, when synced
  // Granulator III's
  ratioMode: boolean // RATIO: the LFO runs at RATIO × the note's frequency (from middle C at the pad's ROOT)
  ratio: number // 0.25..8
  amount: number // 0..1: its depth, before the routes' amounts
  stereo: number // degrees 0..180: the right side's phase apart from the left (grain routes play each side's)
  phase: number // a pad's LFO starts each note here, degrees (0 / 90 / 180); -1: FREE (where a running LFO would be)
  quant: number // 0..1: steps the output into multiples of this (0: smooth)
}
export const LFO_RATIO_MIN = 0.25
export const LFO_RATIO_MAX = 8
/** RATIO mode's reference: middle C */
export const LFO_RATIO_HZ = 261.63
export const LFO_PHASES = [0, 90, 180, -1]

/** LFO frequency in Hz: free rate, one cycle per division at the current tempo, or RATIO × middle C (a pad's LFO
 *  follows the note from there). */
export const lfoHz = (lfo: Lfo, bpm: number) =>
  lfo.ratioMode ? LFO_RATIO_HZ * lfo.ratio : lfo.sync ? bpm / 60 / divisionBeats(lfo.division) : lfo.rate
export interface ModRoute {
  source: ModSource
  dest: ModDest
  amount: number // -1..1 of the destination's scale
  /** a two-sided source (an LFO, bend) taken as 0..1 instead of -1..1: it only pushes one way (the Play view's LFO
   *  sweeps POS forward of where it's set, never back) */
  unipolar?: boolean
}
/**
 * MPE's per-note dimensions a patch binds to its sound: STRIKE (how hard the key is hit), PRESS (pressure into the held
 * key), SLIDE (moving up / down the key: CC74). A patch's bindings act only while MPE is on; off, it plays as it always
 * did. (GLIDE, the per-note bend, bends the pitch already; LIFT, the release velocity, SSB doesn't read.)
 */
export type MpeSurface = 'strike' | 'press' | 'slide'
export const MPE_SURFACES: { id: MpeSurface; label: string; source: ModSource; hint: string }[] = [
  { id: 'strike', label: 'STRIKE', source: 'velocity', hint: 'how hard the key is hit' },
  { id: 'press', label: 'PRESS', source: 'aftertouch', hint: 'pressure into the key while it is held' },
  { id: 'slide', label: 'SLIDE', source: 'timbre', hint: 'moving up / down the key (CC74)' },
]
export interface MpeBinding {
  surface: MpeSurface
  dest: ModDest
  /** -1..1 of the destination's scale, as a route's */
  amount: number
  /** only these slots (0..2); absent: every slot */
  slots?: number[]
}
/** A patch's MPE bindings as the routes one slot's layer gets (only while MPE is on). */
export function mpeRoutes(bindings: MpeBinding[] | undefined, slot: number): ModRoute[] {
  const source = (s: MpeSurface) => MPE_SURFACES.find((x) => x.id === s)?.source
  return (bindings ?? []).flatMap((b) => {
    const src = source(b.surface)
    return src && b.amount && (!b.slots || b.slots.includes(slot)) ? [{ source: src, dest: b.dest, amount: b.amount }] : []
  })
}
export interface ModMatrix {
  lfo1: Lfo
  lfo2: Lfo
  routes: ModRoute[]
}
const LFO_G3 = { ratioMode: false, ratio: 1, amount: 1, stereo: 0, phase: 0, quant: 0 }
export const defaultMatrix = (): ModMatrix => ({
  lfo1: { shape: 'sine', rate: 5, sync: false, division: '1/8', ...LFO_G3 },
  lfo2: { shape: 'triangle', rate: 0.5, sync: false, division: '1/1', ...LFO_G3 },
  routes: [],
})
const migrateMatrix = (m?: Partial<ModMatrix>): ModMatrix => {
  const d = defaultMatrix()
  return { lfo1: { ...d.lfo1, ...m?.lfo1 }, lfo2: { ...d.lfo2, ...m?.lfo2 }, routes: m?.routes ?? [] }
}

/** tape: pitch and speed both change playback rate. stretch: granular, speed and pitch independent. */
export type TimeMode = 'tape' | 'stretch'

export interface SoundSettings {
  name: string
  tag: string
  // play
  volume: number // 0..1.5 linear gain
  volKey: number // dB an octave from ROOT, -3..3 (Granulator III's Key > Vol)
  pan: number // -1..1
  repeat: number // 0 = loop forever, N = play N times
  choke: number // 0 = none, 1..8 = choke group
  mode: TriggerMode
  // tune
  pitch: number // semitones -24..24
  fine: number // cents -100..100
  speed: number // 0.25..4
  timeMode: TimeMode
  /** the TUNER's NOTE: one of the 12, as a note number (its pitch class is what counts; AUTO uses the clip's nearest octave); unset: C */
  tunerNote?: number
  /** the TUNER's AUTO: each clip the VCO's garden or wave prompt makes is retuned onto tunerNote as it arrives */
  tunerAuto?: boolean
  // clip
  clipIn: number // 0..1 of duration: START
  clipOut: number // 0..1 of duration: END
  /**
   * The sustain loop, 0..1 of duration, held inside START..END (timing.ts clipBounds): a note plays from START into it,
   * goes round it (RPT passes; ∞ while held), then on through the tail to END. 0 and 1: the clip itself, as before.
   * Tape playback of a sample only (grains, STRETCH, wavetables and SFZ zones keep their own).
   */
  loopStart: number
  loopEnd: number
  // amp envelope (seconds, sustain 0..1)
  attack: number
  decay: number
  sustain: number
  release: number
  envKey: number // 0..1: higher notes run the ADSR faster, × 2^(it × semitones from ROOT / 12) (Key > Env 1)
  // filter
  filterType: FilterType
  cutoff: number // Hz
  resonance: number // Q
  filterWidth: number // semitones -48..48: Granulator III's types, the second stage from the first
  filterKey: number // 0..1: the cutoff follows the note from ROOT (1: an octave an octave)
  // filter envelope
  fEnvAmount: number // octaves -5..5
  fAttack: number
  fDecay: number
  fSustain: number
  fRelease: number
  fEnvKey: number // 0..1: likewise the filter ADSR (Key > Env 2)
  // grain cloud (audio/grainMath.ts): Granulator II's, its parameter names in brackets
  grain: boolean // on: the pad plays as a cloud of grains
  grainFreq: number // [GrainSize] Hz: grains start this often per slot and last one period (two overlap)
  grainFreqKey: number // [Grain<Key] 0..1: GRAIN follows the note
  grainFreqRnd: number // [Grain<Random] 0..1: GRAIN wanders up to ±25 semitones
  grainStereo: number // [GrainSpread] 0..1: left and right grain rates apart by up to two octaves
  grainPos: number // [FilePos] 0..1 within clip
  grainPosKey: number // [FilePos<Key] -1..1: POS moves 1 % of the clip per semitone at ±1
  grainSpray: number // [Spray] ms of random offset per grain
  grainSpraySlope: number // [SpraySlope] 1..10: offsets cluster nearer POS
  grainSpraySign: SpraySign // [SpraySign]
  grainWindow: number // [WindowShape] 0..1: sine window .. square half a period wide
  grainSymmetry: Symmetry // [WindowSymmetry]
  grainTuneKey: number // [Tune<Key] 0..1: the note transposes the sample
  grainTuneRnd: number // [Tune<Rnd] 0..1: random rate per grain
  grainAmpMode: AmpMode // [FluxusMode]
  grainAmp: number // [FluxusAmount] 0..1
  grainVoid: number // [AmpVoidResidual] 0..1: what VOID leaves of a dropped grain
  grainFm: boolean // [FMOn]
  grainFmFreq: number // [FMFreq] Hz
  grainFmAmount: number // [FMAmount] 0..250 (× 0.02 ms of position swing)
  grainFmKey: number // [FM<Key] 0..2
  grainScanOn: boolean // [ScanOn]
  grainScanTime: number // [ScanTime] %: 100 = real time
  grainScanDist: number // [ScanDistance] 0..1 of the clip
  grainScanCurve: number // [ScanCurve] 0.5..2
  // Granulator III's additions, its parameter names in brackets
  grainMode: GrainMode // [Grain Mode] CLASSIC (Granulator II) / LOOP / CLOUD
  grainSkew: number // [Shape] 0..1, 0.5 = none: CLASSIC's window leans early / late; LOOP's crossfade
  grainDensity: number // [Density] 2..20: CLOUD's grains a side
  grainReverse: number // [Reverse] 0..1: the chance a LOOP segment plays backwards
  grainVariation: number // [Variation] 0..1: scales the random amounts below
  grainVarPos: number // [Position Variation] ms, always later in the sample
  grainVarSize: number // [Grain Size Variation] semitones of grain length, ±
  grainVarPitch: number // [Pitch Variation] semitones, ± (CLOUD)
  grainVarVol: number // [Volume Variation] dB
  grainDetune: number // [Spread] semitones: left lower, right higher
  grainNoteRnd: number // [Random > Pitch] semitones: each note's pitch, ± at random
  grainScanLoop: boolean // [Loop] SCAN starts over at S.DIST
  grainScanKey: boolean // [Key > Scan] SCAN's speed follows the note
  // SpaceCraft's grain controls (the VCO Play view)
  grainLength: number // 0.01..1: a grain sounds for this share of its full length (its window squeezed in), then silence
  grainBackwards: boolean // every grain reads the sample backwards from where it starts (LOOP: every segment reversed)
  grainSync: boolean // SYNC: GRAIN is a tempo division (grainBeats) instead of free Hz
  grainBeats: number // beats a grain under SYNC; 0 = the top band, where GRAIN stays free (grainFreq)
  pitchScale: boolean // PITCH · RING's SCALE: the pitch it sets snaps to pitchScaleId
  pitchScaleId: ScaleId // the scale PITCH · RING's SCALE snaps to (lib/play/seq.ts)
  // SpaceCraft's sample tuning: the sample's own key, on top of PITCH / FINE (which the pitch pad plays)
  tuneCoarse: number // semitones -12..12
  tuneFine: number // cents -100..100
  stereoPhase: number // ms 0..30: the right channel this much later than the left (a mono sample made wide)
  mpeGrain: boolean // MPE GRAIN: a note's sideways bend moves where its grains fire instead of its pitch
  // wavetable (audio/wavetable.ts): a sample of equal single cycles, played as an oscillator from one cycle blended
  // into the next. wtSize says the sample is one (the AKWF tables, a wavetable WAV); the VCO shows WT and BLEND for it
  wtSize: number // frames a cycle (0: not a wavetable, it plays as a sample)
  wt: number // the cycle it plays, 0.. (wrapping round past the last)
  wtBlend: number // 0..1: how much of the next cycle (1: all of it); the last cycle's next is the first
  // ring modulator, after the filter and EQ: x × ((1 − mix) + mix × sin(2π · freq · t)), its phase 0 at the note
  ringMix: number // 0..1 (0: off)
  ringFreq: number // Hz 20..5000
  // delay
  delayTime: number // seconds
  delayFeedback: number // 0..0.9
  delayMix: number // 0..1
  // reverb
  reverbSize: number // seconds of impulse
  reverbDecay: number // decay exponent
  reverbDamp: number // 0..1: the tail darkens as it decays
  reverbMix: number // 0..1
  // eq (dB)
  eqLow: number
  eqMid: number
  eqHigh: number
  // keys
  rootNote: number // MIDI note that plays the sample at its recorded pitch
  velAmount: number // 0..1 how much velocity changes volume
  bendRange: number // semitones
  // modulation
  mod: ModMatrix
  /** linked pads played as extra oscillators (max 3) */
  vcos: VcoSlot[]
  // midi
  midiNote: number | null
}

export type LoopMode = 'no_loop' | 'one_shot' | 'loop_continuous' | 'loop_sustain'

/** One sample of a multi-sample (SFZ) instrument, mapped to a key × velocity range. Times in seconds. */
export interface Zone {
  audioId: string
  lokey: number
  hikey: number
  lovel: number // 1..127
  hivel: number
  keycenter: number
  keytrack: number // cents per key / 100 (100 = normal)
  transpose: number // semitones
  tune: number // cents
  volume: number // dB
  pan: number // -100..100
  offset: number
  end: number // 0 = to the end of the sample
  loopMode: LoopMode
  loopStart: number
  loopEnd: number
  seqLength: number
  seqPosition: number
  lorand: number
  hirand: number
  env?: { a?: number; d?: number; s?: number; r?: number }
  /** base amplitude % when amplitude_onccN is present */
  amplitude?: number
  /** 'release' regions sound on note-off (piano damper noise, etc.) */
  trigger?: 'attack' | 'release'
  /** release regions: dB lost per second the note was held */
  rtDecay?: number
  /** only sounds while these CCs are inside their ranges (0..127) */
  ccRange?: Record<number, [number, number]>
  /** CC-driven offsets: amount applies at CC = 127 */
  ccMods?: ZoneCcMod[]
  filter?: ZoneFilter
  lfos?: ZoneLfo[]
}

export interface ZoneCcMod {
  cc: number
  target: 'volume' | 'amplitude' | 'pan' | 'pitch' | 'cutoff' | 'resonance'
  amount: number // dB, %, %, cents, cents, dB
}

export interface ZoneFilter {
  type: BiquadFilterType
  cutoff: number // Hz
  resonance: number // dB
  keytrack: number // cents per key from keycenter
  keycenter: number
  veltrack: number // cents at velocity 127
  env?: { a: number; d: number; s: number; r: number; depth: number } // depth in cents
}

export interface ZoneLfo {
  target: 'pitch' | 'cutoff' | 'volume' | 'pan'
  freq: number
  depth: number // cents, cents, dB, %
  delay: number // seconds before it starts
  wave: OscillatorType
  invert?: boolean
}

export interface Sound {
  id: string
  /** Audio blobs are shared between duplicates, so they're keyed separately. For SFZ pads: the zone nearest the root. */
  audioId: string
  fileName: string
  settings: SoundSettings
  /** present for SFZ instruments: the pad plays zones chosen by note and velocity */
  zones?: Zone[]
  /** SFZ <control> set_ccN / set_hdccN: controller values (0..1) the instrument expects to start from */
  ccDefaults?: Record<number, number>
  fav?: boolean
}

/** Every audio blob a pad needs (its own plus its zones'). */
export const soundAudioIds = (s: Sound) => [s.audioId, ...(s.zones ?? []).map((z) => z.audioId)]

/** Granulator II's own starting point: 5 Hz grains (200 ms) at POS, following the keyboard, nothing random. */
export const GRAIN_DEFAULTS = {
  grain: false,
  grainFreq: 5,
  grainFreqKey: 1,
  grainFreqRnd: 0,
  grainStereo: 0,
  grainPos: 0.5,
  grainPosKey: 0,
  grainSpray: 0,
  grainSpraySlope: 1,
  grainSpraySign: 'sym' as SpraySign,
  grainWindow: 0,
  grainSymmetry: 'std' as Symmetry,
  grainTuneKey: 1,
  grainTuneRnd: 0,
  grainAmpMode: 'flux' as AmpMode,
  grainAmp: 0,
  grainVoid: 0,
  grainFm: false,
  grainFmFreq: 220,
  grainFmAmount: 0,
  grainFmKey: 1,
  grainScanOn: false,
  grainScanTime: 100,
  grainScanDist: 1,
  grainScanCurve: 1,
  // Granulator III's defaults (CLASSIC: Granulator II as it was)
  grainMode: 'classic' as GrainMode,
  grainSkew: 0.5,
  grainDensity: 4,
  grainReverse: 0,
  grainVariation: 0,
  grainVarPos: 1000,
  grainVarSize: 0,
  grainVarPitch: 0,
  grainVarVol: 0,
  grainDetune: 0,
  grainNoteRnd: 0,
  grainScanLoop: false,
  grainScanKey: false,
  grainLength: 1,
  grainBackwards: false,
  grainSync: false,
  grainBeats: 0,
  pitchScale: false,
  pitchScaleId: 'major' as ScaleId,
}

export function defaultSettings(name = 'SOUND'): SoundSettings {
  return {
    name,
    tag: '',
    volume: 1,
    volKey: 0,
    pan: 0,
    repeat: 1,
    choke: 0,
    mode: 'stop',
    pitch: 0,
    fine: 0,
    speed: 1,
    timeMode: 'tape',
    clipIn: 0,
    clipOut: 1,
    loopStart: 0,
    loopEnd: 1,
    attack: 0.001,
    decay: 0.2,
    sustain: 1,
    release: 0.02,
    envKey: 0,
    filterType: 'lowpass',
    cutoff: 20000,
    resonance: 0.7,
    filterWidth: -12,
    filterKey: 0,
    fEnvAmount: 0,
    fAttack: 0.001,
    fDecay: 0.3,
    fSustain: 0,
    fRelease: 0.2,
    fEnvKey: 0,
    ...GRAIN_DEFAULTS,
    wtSize: 0,
    wt: 0,
    wtBlend: 0,
    ringMix: 0,
    ringFreq: 440,
    tuneCoarse: 0,
    tuneFine: 0,
    stereoPhase: 0,
    mpeGrain: false,
    delayTime: 0.25,
    delayFeedback: 0.35,
    delayMix: 0,
    reverbSize: 2,
    reverbDecay: 3,
    reverbDamp: 0,
    reverbMix: 0,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    rootNote: 60,
    velAmount: 1,
    bendRange: 2,
    mod: defaultMatrix(),
    vcos: [],
    midiNote: null,
  }
}

/** Grain settings of earlier versions, which the Granulator II model replaced. */
const OLD_GRAIN_KEYS = [
  'grainSize', 'grainWidth', 'grainRate', 'grainDensity', 'grainKey', 'grainScan', 'grainShape', 'grainJitter',
  'grainReverse', 'grainSpread', 'grainStreams', 'grainScatter', 'grainDrift',
]

/**
 * Clouds saved before the Granulator II model keep their grain length (SIZE in ms becomes GRAIN = 1000 / size Hz)
 * and their POS; everything else starts from Granulator II's defaults, nothing random (their old SPRAY and SCATTER
 * are what turned short grains to noise). Before 0.2 a SIZE of 0 meant off.
 */
function migrateGrains(raw: Record<string, unknown>) {
  if (raw.grainFreq !== undefined) return
  const size = Number(raw.grainSize) || 0
  const on = raw.grain === undefined ? size > 0 : !!raw.grain
  const pos = raw.grainPos === undefined ? GRAIN_DEFAULTS.grainPos : Number(raw.grainPos)
  for (const k of OLD_GRAIN_KEYS) delete raw[k]
  Object.assign(raw, GRAIN_DEFAULTS, {
    grain: on,
    grainPos: pos,
    grainFreq: size > 0 ? Math.min(GRAIN_FREQ_MAX, Math.max(GRAIN_FREQ_FLOOR, 1000 / size)) : GRAIN_DEFAULTS.grainFreq,
  })
}

/** Fill in settings added since a board was saved, and map renamed ones. */
export function migrateSettings(raw: Partial<SoundSettings> & { fadeIn?: number; fadeOut?: number }): SoundSettings {
  // (0.19's sequencer, since removed: its scale is the pitch pad's now; the grid itself goes)
  const { fadeIn, fadeOut, seq: _seq, seqScale, seqGrid: _g, seqEnv: _e, seqAttack: _a, seqRelease: _r, seqSingle: _s, ...rest } =
    raw as typeof raw & Record<'seq' | 'seqScale' | 'seqGrid' | 'seqEnv' | 'seqAttack' | 'seqRelease' | 'seqSingle', unknown>
  migrateGrains(rest as Record<string, unknown>)
  const s = { ...defaultSettings(raw.name), ...rest, mod: migrateMatrix(raw.mod), vcos: raw.vcos ?? [] }
  if (seqScale && raw.pitchScaleId === undefined) s.pitchScaleId = seqScale as ScaleId
  if (fadeIn !== undefined && raw.attack === undefined) s.attack = Math.max(0.001, fadeIn)
  if (fadeOut !== undefined && raw.release === undefined) s.release = Math.max(0.001, fadeOut)
  return s
}

export interface GlobalFx {
  chorusRate: number // Hz
  chorusDepth: number // 0..1
  chorusMix: number // 0..1
  delayTime: number
  delayFeedback: number
  delayMix: number
  reverbSize: number
  reverbDecay: number
  reverbMix: number
  delaySync: boolean
  delayDivision: string
}

export const defaultGlobalFx = (): GlobalFx => ({
  chorusRate: 0.6,
  chorusDepth: 0.5,
  chorusMix: 0,
  delayTime: 0.375,
  delayFeedback: 0.4,
  delayMix: 0,
  reverbSize: 3,
  reverbDecay: 3,
  reverbMix: 0,
  delaySync: false,
  delayDivision: '1/8.',
})

export type ListView = 'pads' | 'grid'

/** the on-screen keyboard (KeyboardBar.vue): for playing with no keyboard at hand */
export interface PianoState {
  on: boolean
  /** how many keys: one of PIANO_SIZES */
  keys: number
  /** octaves up or down from where that size starts */
  octave: number
  /** every note's velocity, 0..1 */
  velocity: number
}
/** the sizes keyboards come in, and the note each starts on at octave 0 (88: A0; 61: C2; 49: C2; 37: C3; 32: F3) */
export const PIANO_SIZES: { keys: number; low: number }[] = [
  { keys: 32, low: 53 },
  { keys: 37, low: 48 },
  { keys: 49, low: 36 },
  { keys: 61, low: 36 },
  { keys: 76, low: 28 },
  { keys: 88, low: 21 },
]
export const defaultPiano = (): PianoState => ({ on: false, keys: 49, octave: 0, velocity: 0.8 })

export interface MasterState {
  /** the on-screen keyboard */
  piano: PianoState
  volume: number
  muted: boolean
  scanlines: boolean
  /** pad size multiplier */
  scale: number
  /** keyboard-play mode: MIDI / computer keys play the selected patch chromatically */
  play: boolean
  mono: boolean
  /** HOLD (Granulator III's latch): released keys keep sounding until a note is played with no key down */
  hold: boolean
  /** how the waveforms are drawn: live (scope, bars, spectro) or the sample (flat, isometric); every display alike */
  waveView: WaveView
  /** the vintage scope's knobs */
  scope: ScopeKnobs
  /** the ISO view's camera, degrees: turned about the floor (yaw) and looking down (pitch); dragged in the view */
  isoView: IsoView
  /** the rack shows the PLAY view: VCO 1-3's Play views side by side, in place of the tabs' panels */
  rackPlay: boolean
  /** how the PLAY view plays: the pads, or VOYAGE (the ship, full screen) -- chosen in VCO 1's PERFORM settings */
  playMode: PlayMode
  /** the rack's mute / solo, per VCO (1-3) of the selected patch: the instance's, not the patch's (vcoHeard) */
  vcoMute: boolean[]
  vcoSolo: boolean[]
  /** the rack's VCO tab showing (0..2) */
  rackTab: number
  /** seconds to slide between notes */
  glide: number
  /** computer-keyboard piano octave shift */
  octave: number
  selectedId: string | null
  /** MPE lower zone: channel 1 = master, 2-16 = one note each */
  mpe: boolean
  /** per-note pitch bend range in MPE, semitones */
  mpeBendRange: number
  /** MIDI notes map to pads in grid order, starting at midiBase */
  midiAuto: boolean
  midiBase: number
  /** internal tempo; used unless following MIDI clock */
  bpm: number
  clockSource: 'internal' | 'midi'
  theme: string
  /** the samples (the sounds catalog) as cards (pads) or a spreadsheet (grid, canvas-datagrid) */
  view: ListView
  /** the patches' likewise */
  patchView: ListView
  /** the grid's control panel for the selected sound is showing (☰ in the grid) */
  gridPanel: boolean
  /** the header's VIEW toggles: the patches and the samples (the sounds), beside the rack when it's on, else full
   *  width; both on, they stack, patches above (at least one of RACK / PATCHES / SAMPLES is always on) */
  showPatches: boolean
  showSamples: boolean
  /** the patches' share of the list pane's height when both are showing (drag the split between them) */
  paneSplit: number
  /** list pane width beside the rack, as a fraction of the window (drag the divider) */
  listWidth: number
  /** control-panel sections folded to their title (shared by every panel) */
  folded: string[]
  /** header sections folded to their title */
  headerFolded: string[]
  /** the defaults a board has had (board.ts load: 1 = PERFORM, TEMPO · MIDI and BOARD folded once; 2 = scanlines off and
   *  the waves drawn 2D, once) */
  uiDefaults?: number
  /** show only favourites, per catalog */
  favSounds: boolean
  favPatches: boolean
  /** factory sounds + patches have been installed once */
  factory: boolean
  /** which factory content the board has: 0/1 = the generated SAW WAVE … NOISE, 2 = AKWF waves, 3 = every AKWF wave and
   *  the built-in patches, 4 = those patches with headroom for chords, 5 = dry, 6 = AKWF wavetables (FACTORY_VERSION) */
  factoryVersion: number
  /** show the selected patch (+ its VCOs) panels under the header */
  rack: boolean
  /** the catalog last used (what an ordering or a shortcut means when both are showing) */
  tab: 'sounds' | 'patches'
  /** the patch the keyboard plays and the header ◀ ▶ steps through */
  patchId: string | null
  fx: GlobalFx
  /** global modulation matrix: applies to every voice */
  mod: ModMatrix
}

export const defaultMaster = (): MasterState => ({
  piano: defaultPiano(),
  volume: 0.8,
  muted: false,
  scanlines: false,
  scale: 1,
  play: false,
  mono: false,
  hold: false,
  waveView: '2d',
  scope: defaultScopeKnobs(),
  isoView: { ...ISO_VIEW },
  rackPlay: false,
  playMode: 'pads',
  vcoMute: [false, false, false],
  vcoSolo: [false, false, false],
  rackTab: 0,
  glide: 0,
  octave: 0,
  selectedId: null,
  mpe: false,
  mpeBendRange: 48,
  midiAuto: true,
  midiBase: 36,
  bpm: 120,
  clockSource: 'internal',
  theme: 'console85',
  view: 'grid',
  patchView: 'grid',
  gridPanel: false,
  showPatches: false,
  showSamples: false,
  paneSplit: 0.5,
  listWidth: 0.33,
  folded: [],
  headerFolded: ['perform', 'tempo', 'board', 'chorus', 'delay', 'reverb'],
  uiDefaults: 2,
  favSounds: false,
  favPatches: false,
  factory: false,
  factoryVersion: 0,
  rack: true,
  tab: 'sounds',
  patchId: null,
  fx: defaultGlobalFx(),
  mod: defaultMatrix(),
})

/**
 * Whether VCO `i` (0-2) of the selected patch is heard, by the rack's mute / solo (a mixer's): a muted one never is
 * (mute wins over solo); while any is soloed, only the soloed ones are. Not heard, a VCO still runs: it goes on feeding
 * the mod matrix, as a MOD-only slot does.
 */
export function vcoHeard(m: Pick<MasterState, 'vcoMute' | 'vcoSolo'>, i: number): boolean {
  if (m.vcoMute?.[i]) return false
  return !m.vcoSolo?.some(Boolean) || !!m.vcoSolo[i]
}

export function migrateMaster(raw?: Partial<MasterState>): MasterState {
  const m = { ...defaultMaster(), ...raw, fx: { ...defaultGlobalFx(), ...raw?.fx }, mod: migrateMatrix(raw?.mod) }
  // a board from before the live views opens on the vintage scope, their new default
  if (raw && !raw.scope) m.waveView = 'scope'
  m.scope = { ...defaultScopeKnobs(), ...raw?.scope }
  m.piano = { ...defaultPiano(), ...raw?.piano }
  if (!PIANO_SIZES.some((p) => p.keys === m.piano.keys)) m.piano.keys = defaultPiano().keys
  m.isoView = { ...ISO_VIEW, ...raw?.isoView }
  // before the VIEW toggles: one catalog at a time, as a tab, shown or not (LIST)
  const old = raw as { list?: boolean; tab?: string } | undefined
  if (old && raw?.showPatches === undefined && raw?.showSamples === undefined) {
    const list = old.list !== false
    m.showPatches = list && old.tab === 'patches'
    m.showSamples = list && old.tab !== 'patches'
  }
  if (!m.rack && !m.showPatches && !m.showSamples) m.showSamples = true
  m.paneSplit = Math.min(0.85, Math.max(0.15, Number(m.paneSplit) || 0.5))
  delete (m as { list?: boolean }).list
  // before the PLAY view held all three: a Play view per slot (vcoPlay), any of them on opens it
  const before = raw as { vcoPlay?: boolean[] } | undefined
  m.rackPlay = !!raw?.rackPlay || (raw?.rackPlay === undefined && !!before?.vcoPlay?.some(Boolean))
  delete (m as { vcoPlay?: boolean[] }).vcoPlay
  m.vcoMute = [0, 1, 2].map((i) => !!raw?.vcoMute?.[i])
  m.vcoSolo = [0, 1, 2].map((i) => !!raw?.vcoSolo?.[i])
  m.rackTab = Math.min(2, Math.max(0, Math.round(Number(raw?.rackTab) || 0)))
  m.playMode = raw?.playMode === 'voyage' ? 'voyage' : 'pads'
  // EQ, RING, DELAY and REVERB are one FX block now (folded as one, open to begin with)
  m.folded = (m.folded ?? []).filter((k) => !['eq', 'ring', 'delay', 'reverb'].includes(k))
  return m
}

// ── presets ────────────────────────────────────────────────────────────────
export interface Preset {
  id: string
  name: string
  settings: Partial<SoundSettings>
}

/** Sample-specific settings a preset leaves alone when copied to another pad. */
export const PRESET_EXCLUDE = ['name', 'tag', 'midiNote', 'rootNote', 'clipIn', 'clipOut', 'loopStart', 'loopEnd', 'vcos'] as const

export function presetSettings(s: SoundSettings): Partial<SoundSettings> {
  const copy: Partial<SoundSettings> = JSON.parse(JSON.stringify(s))
  for (const k of PRESET_EXCLUDE) delete copy[k]
  return copy
}

// ── patches ──────────────────────────────────────────────────────────────────
/** One sound inside a patch: the patch's own copy of its settings, playing that sound's audio. */
export interface PatchLayer {
  id: string
  soundId: string
  settings: SoundSettings
}

/** The header knobs a patch remembers. */
export interface PatchHeader {
  volume: number
  glide: number
  mono: boolean
  mpe: boolean
  mpeBendRange: number
  bpm: number
  fx: GlobalFx
  mod: ModMatrix
}

/**
 * A patch: layers[0] is the main voice; its settings.vcos slots point at the other layers by layer id.
 * Plus the header settings that go with it.
 */
/**
 * A patch slot: a layer plus how it joins the patch. Slot 1 is the main voice (always heard, follows the keyboard);
 * slots 2–3 layer on top of it. In the mod matrix, VCO n is slot n's live signal.
 */
export interface PatchSlot {
  layer: PatchLayer
  level: number
  audible: boolean // false = mod only
  track: boolean // follow the played key; false = play fixedNote
  transpose: number
  fine: number
  fixedNote: number
  tuning: TuningMode
  tuningDepth: number
  /** the PROMPT GARDEN (lib/garden/garden.ts): this VCO regrowing its own sample from rings of words */
  garden?: Garden
}
export const PATCH_SLOTS = 3

export interface Patch {
  id: string
  name: string
  tag: string
  fav?: boolean
  /** a built-in patch's id in lib/factory.ts (the one it was made from), so it is known whatever it's called now */
  factoryId?: string
  /** the level trim (dB, lib/factoryLevels.ts) a built-in patch was installed with, so a re-levelling knows where it starts */
  factoryLevel?: number
  /** always PATCH_SLOTS long; null = empty slot */
  slots: (PatchSlot | null)[]
  header: PatchHeader
  /** what the MPE surfaces do to this patch (only while MPE is on) */
  mpe?: MpeBinding[]
}

export const patchLayers = (p: Patch) => p.slots.filter((x): x is PatchSlot => !!x).map((x) => x.layer)
/** the slot that plays as the main voice: slot 1, or the first filled one */
export const carrierSlot = (p: Patch) => p.slots.find((x): x is PatchSlot => !!x) ?? null
export const newSlot = (layer: PatchLayer): PatchSlot => ({ layer, ...defaultVco() })

export const headerOf = (m: MasterState): PatchHeader =>
  JSON.parse(
    JSON.stringify({
      volume: m.volume,
      glide: m.glide,
      mono: m.mono,
      mpe: m.mpe,
      mpeBendRange: m.mpeBendRange,
      bpm: m.bpm,
      fx: m.fx,
      mod: m.mod,
    }),
  )

export function migratePatch(p: Patch & { layers?: PatchLayer[] }): Patch {
  const h = p.header ?? ({} as Partial<PatchHeader>)
  const d = defaultMaster()
  const fix = (l: PatchLayer): PatchLayer => ({ ...l, settings: migrateSettings(l.settings) })
  let slots: (PatchSlot | null)[]
  if (p.slots) slots = p.slots.map((x) => (x ? { ...defaultVco(), ...x, layer: fix(x.layer) } : null))
  else {
    // older patches: layers[0] + its settings.vcos → slots 1..3
    const [main, ...rest] = p.layers ?? []
    slots = main ? [newSlot(fix(main))] : [null]
    for (const v of main?.settings.vcos ?? []) {
      const l = rest.find((x) => x.id === v.soundId)
      if (l && slots.length < PATCH_SLOTS) slots.push({ ...v, layer: fix(l) } as PatchSlot)
    }
    if (main) slots[0]!.layer.settings.vcos = []
  }
  while (slots.length < PATCH_SLOTS) slots.push(null)
  const { layers: _old, ...rest } = p
  void _old
  return {
    ...rest,
    tag: p.tag ?? '',
    // a garden saved by an older SSB gets what it lacks (PADS GROW TOO, ...)
    slots: slots.slice(0, PATCH_SLOTS).map((x) => (x?.garden ? { ...x, garden: migrateGarden(x.garden) } : x)),
    header: {
      ...headerOf(d),
      ...h,
      fx: { ...defaultGlobalFx(), ...h.fx },
      mod: migrateMatrix(h.mod),
    },
  }
}

/** A saved preset's settings, with grain fields from before 0.2 mapped (see migrateGrains). */
export function migratePresetSettings(p: Partial<SoundSettings>): Partial<SoundSettings> {
  const copy = { ...p } as Record<string, unknown>
  migrateGrains(copy)
  return copy as Partial<SoundSettings>
}
