<script setup lang="ts">
import { computed, ref } from 'vue'
import { useBoard } from '../stores/board'
import { audioDuration, getBuffer } from '../audio/engine'
import { cycleFillSeconds, fmtEntry, tableCount } from '../audio/wavetable'
import { isTableAudioId, tableFolderOf, tableLength, waveAt, waveLabel } from '../lib/akwf'
import {
  fmtCents, fmtChoke, fmtDb, fmtFinePct, fmtFix1, fmtFix2, fmtGrainHz, fmtHz, fmtMs, fmtNum, fmtOct, fmtPan, fmtPct, fmtQ,
  fmtSignedPct, fmtWholePct, fmtDbOct,
  fmtRatio, fmtRepeat, fmtSec, fmtSemis, fmtSemisJitter, fmtSemisSpread, midiNoteName,
} from '../lib/format'
import { joinTags, splitTags } from '../lib/tags'
import {
  FILTER_LABEL, FILTER_TYPES, GRAIN_DEFAULTS, type Patch, soundAudioIds, TRIGGER_MODE_INFO,
  TRIGGER_MODES, type Sound,
} from '../types'
import {
  DENSITY_MAX, DENSITY_MIN, DETUNE_MAX, FM_AMOUNT_MAX, FM_FREQ_MAX, FM_FREQ_MIN, GRAIN_FREQ_MAX, GRAIN_MODES,
  grainFreqMin, NOTE_RND_MAX, SCAN_DIST_MIN, SCAN_TIME_MAX, SCAN_TIME_MIN, SPRAY_MAX, SPRAY_SIGNS, SYMMETRIES,
  VAR_PITCH_MAX, VAR_POS_MAX, VAR_SIZE_MAX, VAR_VOL_MAX, GRAIN_LENGTH_MIN } from '../audio/grainMath'
import { isSvfType, SVF_TABLE } from '../audio/svfMath'
import { capture, CAPTURE_SECONDS } from '../audio/capture'
import Knob from './Knob.vue'
import Waveform from './Waveform.vue'
import KeyMap from './KeyMap.vue'

/**
 * wide: spread across the full row (pads view); otherwise a fixed-width column (rack).
 * role: shown in the rack as the patch or as one of its VCOs (VCOs don't nest, so they hide their own VCO section).
 */
const props = defineProps<{ sound: Sound; hue: number; wide?: boolean; role?: string; patch?: Patch }>()
/** a pad in the Sounds catalog (not a patch layer) */
const isPad = computed(() => !props.role || props.role === 'sound')
const board = useBoard()
const s = computed(() => props.sound.settings)
const confirmDelete = ref(false)
const confirmReset = ref(false)
const presetMenu = ref(false)
const presetName = ref('')
const routeCount = computed(() => s.value.mod.routes.length)
const fmtNote = (v: number) => midiNoteName(Math.round(v))
/** ROOT's letter, without its octave (what AUTO tunes new clips to) */
const rootLetter = computed(() => midiNoteName(Math.round(s.value.rootNote ?? 60)).replace(/-?\d+$/, ''))
/** folded sections show just their title bar (state shared by every panel) */
const isFolded = (key: string) => board.master.folded.includes(key)
function toggleFold(key: string) {
  const f = board.master.folded
  board.master.folded = isFolded(key) ? f.filter((k) => k !== key) : [...f, key]
}
const fmtBend = (v: number) => `±${Math.round(v)}st`
/** GRAIN's long end is one grain as long as the sample (the longest zone's, for SFZ); 0.25 Hz until it's decoded */
const grainMin = () =>
  grainFreqMin(
    tableWaves.value
      ? cycleFillSeconds(s.value.wtSize, getBuffer(props.sound.audioId)?.sampleRate ?? 44100) // a table's grains play its wave
      : Math.max(0, ...soundAudioIds(props.sound).map((id) => audioDuration(id))),
  )
/** the value after `v` in `list`, round again at the end (the chips that cycle) */
const next = <T,>(list: readonly T[], v: T): T => list[(list.indexOf(v) + 1) % list.length]
/** a count (DENSITY) */
const fmtCount = (v: number) => `${Math.round(v)}`

function savePreset() {
  board.savePreset(props.sound.id, presetName.value || s.value.name)
  presetName.value = ''
}
const modeInfo = computed(() => TRIGGER_MODE_INFO[s.value.mode])
/** the loop markers play: a sample on tape (not grains, STRETCH, a wavetable or SFZ zones) */
const loopable = computed(() => !s.value.grain && s.value.timeMode !== 'stretch' && !tableWaves.value && !props.sound.zones?.length)

// a wavetable (audio/wavetable.ts): WT picks its wave, BLEND fades it into the next
const tableWaves = computed(() => {
  if (!(s.value.wtSize > 0) || props.sound.zones?.length) return 0
  const id = props.sound.audioId
  if (isTableAudioId(id)) return tableLength(tableFolderOf(id))
  const buf = getBuffer(id)
  return buf ? tableCount(buf.length, s.value.wtSize) : 0
})
const fmtWt = (v: number) => fmtEntry(v, tableWaves.value)
/** the display's height: taller for ISO (a wavetable's 2D is ISO too), whose floor seen from above needs the room */
const scopeH = computed(() => {
  const view = board.master.waveView
  const iso = view === 'iso' || (view === '2d' && tableWaves.value > 0)
  return iso ? (props.wide ? 150 : 120) : props.wide ? 72 : 52
})
/** the AKWF wave WT is on, by name */
const wtWave = computed(() => {
  const id = props.sound.audioId
  const name = isTableAudioId(id) ? waveAt(tableFolderOf(id), s.value.wt) : undefined
  return name ? waveLabel(name) : ''
})
const learning = computed(() => board.midi.learning === props.sound.id)

// CAPTURE (Granulator III's): the input's last seconds into a new pad with this one's settings (hidden for now)
const SHOW_CAPTURE = false
const capSeconds = ref(2)
const capBusy = ref(false)
const nextCapLen = () => (capSeconds.value = CAPTURE_SECONDS[(CAPTURE_SECONDS.indexOf(capSeconds.value) + 1) % CAPTURE_SECONDS.length])
const toggleInput = () => (capture.on.value ? capture.stop() : void capture.start())
async function doCapture() {
  capBusy.value = true
  try {
    const got = await capture.grab(capSeconds.value)
    if (got) await board.addCapture(props.sound.id, got.channels, got.rate)
    else board.toast = 'Nothing on the input yet'
  } finally {
    capBusy.value = false
  }
}

function doReset() {
  board.resetSettings(props.sound.id)
  confirmReset.value = false
}
</script>

<template>
  <div class="panel" :class="{ wide }" @pointerdown.stop @click.stop>
    <div class="screws"><i /><i /><i /><i /></div>

    <div class="top">
      <div class="scope">
        <Waveform :sound="sound" :hue="hue" :height="scopeH" />
        <KeyMap v-if="sound.zones?.length" :sound="sound" />
      </div>
    <div v-if="isPad" class="fields">
      <v-text-field v-model="s.name" label="NAME" density="compact" variant="outlined" hide-details spellcheck="false" />
      <v-combobox
        :model-value="splitTags(s.tag)"
        :items="board.tags"
        label="TAGS"
        density="compact"
        variant="outlined"
        multiple
        chips
        closable-chips
        hide-details
        @update:model-value="(v: string[]) => (s.tag = joinTags(v.flatMap((t) => splitTags(t))))"
      />
    </div>
    </div>

    <div class="modules">
      <section class="module" :class="{ folded: isFolded('play') }">
        <h4>PLAY
          <button class="fold" :title="isFolded('play') ? 'Show' : 'Fold'" @click="toggleFold('play')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.volume" label="VOL" :max="1.5" :default="1" :format="fmtPct" />
          <Knob v-model="s.pan" label="PAN" :min="-1" :max="1" :default="0" bipolar :format="fmtPan" />
          <Knob v-model="s.volKey" label="K>VOL" :min="-3" :max="3" :step="0.1" :default="0" bipolar :format="fmtDbOct" title="Level by key: dB an octave from ROOT" />
          <Knob v-model="s.repeat" label="RPT" :min="0" :max="16" :step="1" :default="1" :format="fmtRepeat" />
          <Knob v-model="s.choke" label="CHOKE" :min="0" :max="8" :step="1" :default="0" :format="fmtChoke" />
        </div>
      </section>

      <section class="module" :class="{ folded: isFolded('tune') }">
        <h4>
          TUNE
          <button
            class="chip"
            :class="{ on: s.timeMode === 'stretch' }"
            :title="s.timeMode === 'tape'
              ? 'TAPE: pitch and speed change together, like a sampler. Click for STRETCH.'
              : 'STRETCH: granular — speed and pitch are independent. Click for TAPE.'"
            @click="s.timeMode = s.timeMode === 'tape' ? 'stretch' : 'tape'"
          >
            {{ s.timeMode === 'tape' ? 'TAPE' : 'STRETCH' }}
          </button>
          <button
            class="chip"
            :class="{ on: s.tunerAuto }"
            :aria-pressed="!!s.tunerAuto"
            :title="s.tunerAuto
              ? `AUTO on: each new clip this VCO grows or prompts is retuned so the key you press plays that note (a new wave to ROOT's note, ${rootLetter}, at its own octave; a garden take to the note the VCO plays it at, octave and all) — click to stop`
              : `AUTO: retune each new clip this VCO grows or prompts so the key you press plays that note: middle C sounds middle C (PITCH and FINE still transpose it)`"
            @click="s.tunerAuto = !s.tunerAuto"
          >
            AUTO
          </button>
          <button class="fold" :title="isFolded('tune') ? 'Show' : 'Fold'" @click="toggleFold('tune')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.pitch" label="PITCH" :min="-24" :max="24" :step="1" :default="0" bipolar :format="fmtSemis" />
          <Knob v-model="s.fine" label="FINE" :min="-100" :max="100" :step="1" :default="0" bipolar :format="fmtCents" />
          <Knob v-model="s.speed" label="SPEED" :min="0.25" :max="4" curve="log" :default="1" :format="fmtRatio" />
        </div>
      </section>


      <section v-if="tableWaves" class="module" :class="{ folded: isFolded('wavetable') }">
        <h4>
          WAVETABLE
          <span class="wt-wave" :title="`The wave WT is on, of ${tableWaves}${s.grain || s.timeMode === 'stretch' ? ' (the grains play it)' : ''}`">{{ wtWave }}</span>
          <button class="fold" :title="isFolded('wavetable') ? 'Show' : 'Fold'" @click="toggleFold('wavetable')"><i /></button>
        </h4>
        <div class="row">
          <Knob
            v-model="s.wt"
            label="WT"
            :min="0"
            :max="Math.max(1, tableWaves - 1)"
            :step="1"
            :default="0"
            :format="fmtWt"
            color="accent"
            title="Wavetable selector: which wave of the table plays"
          />
          <Knob
            v-model="s.wtBlend"
            label="WT BLEND"
            :default="0"
            :format="fmtPct"
            color="accent"
            title="How much of the next wave is blended in, at the same phase: 0 % this wave, 50 % half and half, 100 % the next (after the last comes the first). WT POS in the matrix sweeps the table"
          />
        </div>
      </section>

      <section class="module" :class="{ folded: isFolded('keys') }">
        <h4>KEYS
          <button class="fold" :title="isFolded('keys') ? 'Show' : 'Fold'" @click="toggleFold('keys')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.rootNote" label="ROOT" :min="0" :max="127" :step="1" :default="60" :format="fmtNote" />
          <Knob v-model="s.velAmount" label="VEL AMT" :default="1" :format="fmtPct" />
          <Knob v-model="s.bendRange" label="BEND" :min="0" :max="48" :step="1" :default="2" :format="fmtBend" />
        </div>
      </section>

      <section class="module" :class="{ folded: isFolded('clip') }">
        <h4>CLIP
          <button class="fold" :title="isFolded('clip') ? 'Show' : 'Fold'" @click="toggleFold('clip')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.clipIn" label="START" :default="0" :format="fmtPct" title="START: where the sample starts playing" />
          <Knob
            v-model="s.loopStart"
            label="LOOP"
            :default="0"
            :format="fmtPct"
            color="success"
            :class="{ dim: !loopable }"
            title="LOOP: where the loop starts again (held inside START..END). A note plays from START into the loop and goes round it — RPT times, or while held at RPT ∞ — then on through the tail to END. Played on tape only (not GRAIN, STRETCH or a wavetable)"
          />
          <Knob
            v-model="s.loopEnd"
            label="L.END"
            :default="1"
            :format="fmtPct"
            color="success"
            :class="{ dim: !loopable }"
            title="LOOP END: where the loop goes back to LOOP. Before END, what's after it is the tail: played once the passes are done, or on release at RPT ∞"
          />
          <Knob v-model="s.clipOut" label="END" :default="1" :format="fmtPct" title="END: where the sample stops" />
        </div>
      </section>

      <section v-if="SHOW_CAPTURE" class="module" :class="{ folded: isFolded('capture') }">
        <h4>CAPTURE
          <button
            class="chip"
            :class="{ on: capture.on.value }"
            title="INPUT: record the audio input (a rolling 16 s) so CAPTURE can take its last seconds"
            @click="toggleInput"
          >
            {{ capture.starting.value ? '…' : 'INPUT' }}
          </button>
          <button class="fold" :title="isFolded('capture') ? 'Show' : 'Fold'" @click="toggleFold('capture')"><i /></button>
        </h4>
        <div class="row cap">
          <div class="cap-meter" title="Input level"><i :style="{ width: `${Math.round(capture.level.value * 100)}%` }" /></div>
          <button class="chip on" title="How much: the last 1 / 2 / 4 / 8 seconds" @click="nextCapLen">{{ capSeconds }}s</button>
          <button
            class="hw-btn"
            :disabled="!capture.on.value || capBusy"
            title="CAPTURE: the input's last seconds (peak-normalised) as a new pad with this pad's settings"
            @click="doCapture"
          >
            <v-icon size="14" icon="mdi-record-circle" />
            <span class="lbl">CAPTURE</span>
          </button>
        </div>
        <p v-if="capture.error.value" class="cap-err">{{ capture.error.value }}</p>
      </section>

      <section class="module" :class="{ folded: isFolded('adsr') }">
        <h4>ADSR
          <button class="fold" :title="isFolded('adsr') ? 'Show' : 'Fold'" @click="toggleFold('adsr')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.attack" label="A" :min="0.001" :max="5" curve="log" :default="0.001" :format="fmtSec" />
          <Knob v-model="s.decay" label="D" :min="0.001" :max="5" curve="log" :default="0.2" :format="fmtSec" />
          <Knob v-model="s.sustain" label="S" :default="1" :format="fmtPct" />
          <Knob v-model="s.release" label="R" :min="0.001" :max="10" curve="log" :default="0.02" :format="fmtSec" />
          <Knob v-model="s.envKey" label="KEY" :default="0" :format="fmtPct" title="Higher notes run the ADSR faster: at 100 % twice as fast an octave up" />
        </div>
      </section>

      <section class="module" :class="{ folded: isFolded('filter') }">
        <h4>
          FILTER
          <v-menu location="bottom start">
            <template #activator="{ props: act }">
              <button class="chip on" v-bind="act" title="Filter type: SSB's LP / HP / BP, or Granulator III's (two state-variable stages, WIDTH apart)">
                {{ FILTER_LABEL[s.filterType] }}
              </button>
            </template>
            <div class="type-menu">
              <button
                v-for="ft in FILTER_TYPES"
                :key="ft"
                :class="{ on: ft === s.filterType, g3: isSvfType(ft) }"
                @click="s.filterType = ft"
              >
                {{ FILTER_LABEL[ft] }}
              </button>
            </div>
          </v-menu>
          <button class="fold" :title="isFolded('filter') ? 'Show' : 'Fold'" @click="toggleFold('filter')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.cutoff" label="CUTOFF" :min="20" :max="20000" curve="log" :default="20000" :format="fmtHz" color="secondary" />
          <Knob v-model="s.resonance" label="RES" :min="0.1" :max="20" curve="log" :default="0.7" :format="fmtQ" color="secondary" />
          <Knob
            v-model="s.filterWidth"
            label="WIDTH"
            :min="-48"
            :max="48"
            :step="1"
            :default="-12"
            bipolar
            :format="fmtSemis"
            color="secondary"
            :class="{ dim: !(isSvfType(s.filterType) && SVF_TABLE[s.filterType][2]) }"
          />
          <Knob v-model="s.filterKey" label="KEY" :default="0" :format="fmtPct" color="secondary" />
        </div>
      </section>

      <section class="module" :class="{ folded: isFolded('filter-adsr') }">
        <h4>FILTER ADSR
          <button class="fold" :title="isFolded('filter-adsr') ? 'Show' : 'Fold'" @click="toggleFold('filter-adsr')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.fEnvAmount" label="AMT" :min="-5" :max="5" :step="0.1" :default="0" bipolar :format="fmtOct" color="secondary" />
          <Knob v-model="s.fAttack" label="A" :min="0.001" :max="5" curve="log" :default="0.001" :format="fmtSec" color="secondary" />
          <Knob v-model="s.fDecay" label="D" :min="0.001" :max="5" curve="log" :default="0.3" :format="fmtSec" color="secondary" />
          <Knob v-model="s.fSustain" label="S" :default="0" :format="fmtPct" color="secondary" />
          <Knob v-model="s.fRelease" label="R" :min="0.001" :max="10" curve="log" :default="0.2" :format="fmtSec" color="secondary" />
          <Knob v-model="s.fEnvKey" label="KEY" :default="0" :format="fmtPct" color="secondary" title="Higher notes run the filter ADSR faster: at 100 % twice as fast an octave up" />
        </div>
      </section>

      <!-- the granulator, as one-row modules (one tall block left holes beside it): GRAIN itself, its MODE and window,
           where grains read (G.POS), their pitch, level, FM, SCAN and VARIATION -->
      <section class="module" :class="{ folded: isFolded('grain'), off: !s.grain }">
        <h4>GRAIN
          <button
            class="chip"
            :class="{ on: s.grain }"
            :title="s.grain ? 'Grain cloud on: the sound plays as grains (Granulator II\'s engine) — click for the plain sample (RPT goes back)' : 'Play the sound as a cloud of grains (Granulator II\'s engine); RPT goes to ∞ so it lasts while the key is held'"
            @click="board.toggleGrain(sound.id)"
          >
            {{ s.grain ? 'ON' : 'OFF' }}
          </button>
          <button class="chip" :class="{ on: s.grainBackwards }" title="BACK: every grain reads the sample backwards from where it starts (in LOOP, every segment reversed)" @click="s.grainBackwards = !s.grainBackwards">BACK</button>
          <button class="fold" :title="isFolded('grain') ? 'Show' : 'Fold'" @click="toggleFold('grain')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainFreq" label="GRAIN" :min="grainMin()" :max="GRAIN_FREQ_MAX" curve="pow" :default="GRAIN_DEFAULTS.grainFreq" :format="fmtGrainHz" color="accent" />
          <Knob v-model="s.grainLength" label="LENGTH" :min="GRAIN_LENGTH_MIN" :max="1" curve="pow" :default="1" :format="fmtPct" color="accent" title="LENGTH: how much of each grain sounds, its window squeezed into it, then silence (short: separate, arpeggio-like grains)" />
          <Knob v-model="s.grainFreqKey" label="G<KEY" :default="GRAIN_DEFAULTS.grainFreqKey" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainFreqRnd" label="G<RND" curve="pow2" :default="0" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainStereo" label="SPREAD" curve="pow" :default="0" :format="fmtPct" color="accent" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('grain-mode'), off: !s.grain }">
        <h4>G.MODE
          <button
            class="chip on"
            title="Granulator III's modes. CLASSIC: Granulator II, two overlapping grains a side. LOOP: plays a segment one grain long and crossfades into the next (XFADE), backwards as often as REVERSE says. CLOUD: DENSITY grains a side, each a little longer than the last, drifting apart — click for the next"
            @click="s.grainMode = next(GRAIN_MODES, s.grainMode)"
          >
            {{ s.grainMode.toUpperCase() }}
          </button>
          <button class="chip on" title="Window: STD (a sine), FALL (its falling half), RISE (its rising half), NOIZ (noise) — click for the next" @click="s.grainSymmetry = next(SYMMETRIES, s.grainSymmetry)">
            {{ s.grainSymmetry.toUpperCase() }}
          </button>
          <button class="fold" :title="isFolded('grain-mode') ? 'Show' : 'Fold'" @click="toggleFold('grain-mode')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainWindow" label="SHAPE" :default="0" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainSkew" :label="s.grainMode === 'loop' ? 'XFADE' : 'SKEW'" :default="GRAIN_DEFAULTS.grainSkew" :format="fmtPct" color="accent" :class="{ dim: s.grainMode === 'cloud' }" />
          <Knob v-model="s.grainDensity" label="DENSITY" :min="DENSITY_MIN" :max="DENSITY_MAX" :step="1" :default="GRAIN_DEFAULTS.grainDensity" :format="fmtCount" color="accent" :class="{ dim: s.grainMode !== 'cloud' }" />
          <Knob v-model="s.grainReverse" label="REVERSE" :default="0" :format="fmtPct" color="accent" :class="{ dim: s.grainMode !== 'loop' }" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('grain-pos'), off: !s.grain }">
        <h4>G.POS
          <button class="chip on" title="SPRAY goes either way (SYM), only later in the sample (RIGHT) or only earlier (LEFT) — click for the next" @click="s.grainSpraySign = next(SPRAY_SIGNS, s.grainSpraySign)">
            {{ s.grainSpraySign.toUpperCase() }}
          </button>
          <button class="fold" :title="isFolded('grain-pos') ? 'Show' : 'Fold'" @click="toggleFold('grain-pos')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainPos" label="POS" :default="0.5" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainPosKey" label="P<KEY" :min="-1" :max="1" :default="0" bipolar :format="fmtSignedPct" color="accent" />
          <Knob v-model="s.grainSpray" label="SPRAY" :max="SPRAY_MAX" curve="pow5" :default="0" :format="fmtMs" color="accent" />
          <Knob v-model="s.grainSpraySlope" label="SLOPE" :min="1" :max="10" curve="pow" :default="1" :format="fmtFix1" color="accent" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('grain-pitch'), off: !s.grain }">
        <h4>G.PITCH
          <button class="fold" :title="isFolded('grain-pitch') ? 'Show' : 'Fold'" @click="toggleFold('grain-pitch')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainTuneKey" label="T<KEY" :default="GRAIN_DEFAULTS.grainTuneKey" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainTuneRnd" label="T<RND" :default="0" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainDetune" label="DETUNE" :max="DETUNE_MAX" curve="pow4" :default="0" :format="fmtSemisSpread" color="accent" />
          <Knob v-model="s.grainNoteRnd" label="N<RND" :max="NOTE_RND_MAX" curve="pow2" :default="0" :format="fmtSemisJitter" color="accent" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('grain-amp'), off: !s.grain }">
        <h4>G.AMP
          <button class="chip on" title="FLUX: each grain's level is random; VOID: grains drop out — click to switch" @click="s.grainAmpMode = s.grainAmpMode === 'flux' ? 'void' : 'flux'">
            {{ s.grainAmpMode.toUpperCase() }}
          </button>
          <button class="fold" :title="isFolded('grain-amp') ? 'Show' : 'Fold'" @click="toggleFold('grain-amp')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainAmp" :label="s.grainAmpMode.toUpperCase()" :default="0" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainVoid" label="RESID" :default="0" :format="fmtPct" color="accent" :class="{ dim: s.grainAmpMode !== 'void' }" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('grain-fm'), off: !s.grain }">
        <h4>G.FM
          <button class="chip" :class="{ on: s.grainFm }" title="FM: a sine swings where the grains read, at FM HZ (following the keys by FM<KEY)" @click="s.grainFm = !s.grainFm">FM</button>
          <button class="fold" :title="isFolded('grain-fm') ? 'Show' : 'Fold'" @click="toggleFold('grain-fm')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainFmFreq" label="FM HZ" :min="FM_FREQ_MIN" :max="FM_FREQ_MAX" curve="pow5" :default="GRAIN_DEFAULTS.grainFmFreq" :format="fmtHz" color="accent" :class="{ dim: !s.grainFm }" />
          <Knob v-model="s.grainFmAmount" label="FM AMT" :max="FM_AMOUNT_MAX" curve="pow" :default="0" :format="fmtFix1" color="accent" :class="{ dim: !s.grainFm }" />
          <Knob v-model="s.grainFmKey" label="FM<KEY" :max="2" :default="GRAIN_DEFAULTS.grainFmKey" :format="fmtPct" color="accent" :class="{ dim: !s.grainFm }" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('grain-scan'), off: !s.grain }">
        <h4>G.SCAN
          <button class="chip" :class="{ on: s.grainScanOn }" title="SCAN: from each note, POS travels S.DIST of the clip; S.TIME 100 % is real time, 200 % half speed" @click="s.grainScanOn = !s.grainScanOn">SCAN</button>
          <button class="chip" :class="{ on: s.grainScanLoop, dim: !s.grainScanOn }" title="S.LOOP: SCAN starts over each time it has travelled S.DIST, instead of stopping there" @click="s.grainScanLoop = !s.grainScanLoop">S.LOOP</button>
          <button class="chip" :class="{ on: s.grainScanKey, dim: !s.grainScanOn }" title="S.KEY: SCAN goes faster for higher notes (an octave up, twice as fast)" @click="s.grainScanKey = !s.grainScanKey">S.KEY</button>
          <button class="fold" :title="isFolded('grain-scan') ? 'Show' : 'Fold'" @click="toggleFold('grain-scan')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainScanTime" label="S.TIME" :min="SCAN_TIME_MIN" :max="SCAN_TIME_MAX" curve="pow4" :default="GRAIN_DEFAULTS.grainScanTime" :format="fmtWholePct" color="accent" :class="{ dim: !s.grainScanOn }" />
          <Knob v-model="s.grainScanDist" label="S.DIST" :min="SCAN_DIST_MIN" :max="1" curve="pow4" :default="GRAIN_DEFAULTS.grainScanDist" :format="fmtFinePct" color="accent" :class="{ dim: !s.grainScanOn }" />
          <Knob v-model="s.grainScanCurve" label="CURVE" :min="0.5" :max="2" curve="pow2" :default="1" :format="fmtFix2" color="accent" :class="{ dim: !s.grainScanOn }" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('grain-var'), off: !s.grain }">
        <h4>G.VAR
          <button class="fold" :title="isFolded('grain-var') ? 'Show' : 'Fold'" @click="toggleFold('grain-var')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.grainVariation" label="VARIATION" curve="pow2" :default="0" :format="fmtPct" color="accent" />
          <Knob v-model="s.grainVarPos" label="V.POS" :max="VAR_POS_MAX" curve="pow2" :default="GRAIN_DEFAULTS.grainVarPos" :format="fmtMs" color="accent" :class="{ dim: !s.grainVariation }" />
          <Knob v-model="s.grainVarSize" label="V.SIZE" :max="VAR_SIZE_MAX" :default="0" :format="fmtSemisJitter" color="accent" :class="{ dim: !s.grainVariation }" />
          <Knob v-model="s.grainVarPitch" label="V.PITCH" :max="VAR_PITCH_MAX" :default="0" :format="fmtSemisJitter" color="accent" :class="{ dim: !s.grainVariation || s.grainMode !== 'cloud' }" />
          <Knob v-model="s.grainVarVol" label="V.VOL" :max="VAR_VOL_MAX" curve="pow2" :default="0" :format="fmtFix1" color="accent" :class="{ dim: !s.grainVariation }" />
        </div>
      </section>

      <!-- the sound's own EQ, ring modulator, delay and reverb: a module each -->
      <section class="module" :class="{ folded: isFolded('eq') }">
        <h4>EQ
          <button class="fold" :title="isFolded('eq') ? 'Show' : 'Fold'" @click="toggleFold('eq')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.eqLow" label="BASS" :min="-12" :max="12" :step="0.5" :default="0" bipolar :format="fmtDb" color="secondary" />
          <Knob v-model="s.eqMid" label="MID" :min="-12" :max="12" :step="0.5" :default="0" bipolar :format="fmtDb" color="secondary" />
          <Knob v-model="s.eqHigh" label="TREBLE" :min="-12" :max="12" :step="0.5" :default="0" bipolar :format="fmtDb" color="secondary" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('ring') }">
        <h4>RING
          <button class="fold" :title="isFolded('ring') ? 'Show' : 'Fold'" @click="toggleFold('ring')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.ringMix" label="MIX" :default="0" :format="fmtPct" color="secondary" title="Ring modulation: how much of the signal is multiplied by the carrier (0: off)" />
          <Knob v-model="s.ringFreq" label="FREQ" :min="20" :max="5000" curve="log" :default="440" :format="fmtHz" color="secondary" :class="{ dim: !s.ringMix }" title="The ring modulator's carrier frequency" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('delay') }">
        <h4>DELAY
          <button class="fold" :title="isFolded('delay') ? 'Show' : 'Fold'" @click="toggleFold('delay')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.delayTime" label="TIME" :min="0.01" :max="2" curve="log" :default="0.25" :format="fmtSec" color="success" />
          <Knob v-model="s.delayFeedback" label="FDBK" :max="0.9" :default="0.35" :format="fmtPct" color="success" />
          <Knob v-model="s.delayMix" label="MIX" :default="0" :format="fmtPct" color="success" />
        </div>
      </section>
      <section class="module" :class="{ folded: isFolded('reverb') }">
        <h4>REVERB
          <button class="fold" :title="isFolded('reverb') ? 'Show' : 'Fold'" @click="toggleFold('reverb')"><i /></button>
        </h4>
        <div class="row">
          <Knob v-model="s.reverbSize" label="SIZE" :min="0.1" :max="6" :default="2" :format="fmtSec" color="success" />
          <Knob v-model="s.reverbDecay" label="DECAY" :min="0.5" :max="10" :default="3" :format="fmtNum" color="success" />
          <Knob v-model="s.reverbMix" label="MIX" :default="0" :format="fmtPct" color="success" />
        </div>
      </section>
    </div>

    <div class="footer">
      <button class="hw-btn mode" :title="`${modeInfo.hint} — click to cycle`" @click="board.cycleMode(sound.id)">
        <span class="leds">
          <i v-for="m in TRIGGER_MODES" :key="m" :class="{ on: m === s.mode }" />
        </span>
        <v-icon size="14" :icon="modeInfo.icon" />
        {{ modeInfo.label }}
      </button>
      <button
        v-if="isPad"
        class="hw-btn"
        :class="{ blink: learning }"
        title="MIDI learn: click, then play a note"
        @click="board.learnMidi(sound.id)"
      >
        <v-icon size="14" icon="mdi-piano" />
        {{ learning ? 'PLAY NOTE…' : s.midiNote !== null ? midiNoteName(s.midiNote) : 'LEARN' }}
      </button>
      <button class="hw-btn" :class="{ lit: routeCount }" title="Modulation matrix for this pad" @click="board.openMatrix(sound.id)">
        <v-icon size="14" icon="mdi-matrix" />
        <span class="lbl">MATRIX</span><span v-if="routeCount" class="badge">{{ routeCount }}</span>
      </button>
      <v-menu v-model="presetMenu" location="top" :close-on-content-click="false">
        <template #activator="{ props: act }">
          <button class="hw-btn" v-bind="act" title="Presets, copy / paste settings">
            <v-icon size="14" icon="mdi-bookmark-music" />
            <span class="lbl">PRESETS</span>
          </button>
        </template>
        <div class="preset-menu" @pointerdown.stop @keydown.stop>
          <div class="pm-row">
            <button class="hw-btn" title="Copy this pad's settings" @click="board.copySettings(sound.id)">
              <v-icon size="14" icon="mdi-content-copy" /> COPY
            </button>
            <button
              class="hw-btn"
              :disabled="!board.clipboard"
              title="Paste copied settings onto this pad"
              @click="board.pasteSettings(sound.id)"
            >
              <v-icon size="14" icon="mdi-content-paste" /> PASTE
            </button>
          </div>
          <div class="pm-row">
            <input v-model="presetName" class="pm-input" :placeholder="s.name" maxlength="40" @keydown.enter="savePreset" />
            <button class="hw-btn" title="Save these settings as a preset" @click="savePreset">
              <v-icon size="14" icon="mdi-content-save" /> SAVE
            </button>
          </div>
          <div v-if="!board.presets.length" class="pm-empty">NO PRESETS YET</div>
          <div v-for="p in board.presets" :key="p.id" class="pm-item">
            <button class="pm-load" :title="`Load ${p.name} onto this pad`" @click="board.loadPreset(sound.id, p.id)">
              {{ p.name }}
            </button>
            <button class="pm-del" title="Delete preset" @click="board.deletePreset(p.id)">
              <v-icon size="14" icon="mdi-close" />
            </button>
          </div>
          <div class="pm-hint">Presets skip name, tag, clip, root note and MIDI note.</div>
        </div>
      </v-menu>
      <button
        v-if="isPad"
        class="hw-btn"
        title="New patch from this sound (its settings become the patch's main layer)"
        @click="board.newPatch(sound.id)"
      >
        <v-icon size="14" icon="mdi-plus-box-multiple" />
        <span class="lbl">NEW PATCH</span>
      </button>
      <v-spacer />
      <template v-if="confirmReset">
        <button class="hw-btn danger" @click="doReset">RESET?</button>
        <button class="hw-btn icon" title="Cancel" @click="confirmReset = false">
          <v-icon size="16" icon="mdi-close" />
        </button>
      </template>
      <button v-else class="hw-btn" title="Reset all knobs to defaults (keeps name, tag, MIDI note)" @click="confirmReset = true">
        <v-icon size="14" icon="mdi-restore" />
        <span class="lbl">RESET</span>
      </button>
      <button v-if="isPad" class="hw-btn icon" title="Duplicate" @click="board.duplicate(sound.id)">
        <v-icon size="16" icon="mdi-content-copy" />
      </button>
      <template v-if="!isPad" />
      <template v-else-if="confirmDelete">
        <button class="hw-btn danger" @click="board.remove(sound.id)">DELETE?</button>
        <button class="hw-btn icon" title="Cancel" @click="confirmDelete = false">
          <v-icon size="16" icon="mdi-close" />
        </button>
      </template>
      <button v-else class="hw-btn icon" title="Delete" @click="confirmDelete = true">
        <v-icon size="16" icon="mdi-delete" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.panel {
  position: relative;
  width: 412px;
  padding: 12px 12px 10px;
  margin-bottom: 8px;
  border-radius: 6px;
  background:
    repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.015) 0 1px, transparent 1px 3px),
    linear-gradient(180deg, var(--panel-hi) 0%, var(--panel-mid) 55%, var(--panel-lo) 100%);
  box-shadow:
    0 10px 24px rgba(0, 0, 0, 0.6),
    inset 0 1px 0 rgba(255, 255, 255, 0.12),
    inset 0 -2px 0 rgba(0, 0, 0, 0.4);
  border: 1px solid #111;
  cursor: default;
}
.screws i {
  position: absolute;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: radial-gradient(circle at 40% 35%, #9a98a0, #3c3b40);
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.5);
}
.screws i:nth-child(1) { top: 4px; left: 4px; }
.screws i:nth-child(2) { top: 4px; right: 4px; }
.screws i:nth-child(3) { bottom: 4px; left: 4px; }
.screws i:nth-child(4) { bottom: 4px; right: 4px; }
.fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin: 8px 0 6px;
}
.scope {
  min-width: 0;
}
/* full-width panel: scope + name/tag side by side, modules flow across the row */
.panel.wide {
  width: 100%;
}
.panel.wide .top {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  margin-bottom: 8px;
}
.panel.wide .scope {
  flex: 1;
}
.panel.wide .fields {
  flex: 0 0 340px;
  grid-template-columns: 1fr;
  margin: 0;
}
.panel.wide .module.wide {
  flex-basis: auto;
}
.panel.wide .module {
  flex-grow: 1;
}
.fields :deep(.v-field) {
  font-family: 'VT323', monospace;
  font-size: 18px;
  background: var(--lcd-bg);
  color: rgb(var(--v-theme-primary));
}
.fields :deep(.v-label) {
  font-family: 'Orbitron', sans-serif;
  font-size: 9px;
  letter-spacing: 0.1em;
}
.modules {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.module {
  flex: 1 1 auto;
  /* a module is never wider than the panel: its title's chips and its knob rows wrap instead (the rack's narrow slots) */
  min-width: 0;
  max-width: 100%;
  padding: 2px 4px 2px;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.18);
}
.module.wide {
  flex-basis: 100%;
}
/* FX: its four groups side by side (wrapping in a narrow slot), each with its own small label */
.fx-groups {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
}
.fx-group {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.fx-lbl {
  margin-left: 2px;
  font-family: 'Orbitron', sans-serif;
  font-size: 7px;
  font-weight: 700;
  letter-spacing: 0.16em;
  color: var(--text-mute);
}
.module {
  position: relative;
}
.module h4 {
  padding-right: 16px;
}
/* folded: title bar only, as narrow as it needs */
.module.folded {
  flex: 0 1 auto;
  padding-bottom: 1px;
}
.module.folded > :not(h4) {
  display: none;
}
.module.folded h4 {
  margin-bottom: 0;
  opacity: 0.7;
}
.fold {
  position: absolute;
  top: 2px;
  right: 3px;
  display: grid;
  place-items: center;
  width: 12px;
  height: 12px;
  padding: 0;
  border: 0;
  background: none;
  appearance: none;
}
/* a little triangle: ▼ open, ◀ folded */
.fold i {
  width: 0;
  height: 0;
  border-left: 4px solid transparent;
  border-right: 4px solid transparent;
  border-top: 5px solid var(--text-mute);
  transition: transform 120ms;
}
.folded .fold i {
  transform: rotate(90deg);
}
.fold:hover i {
  border-top-color: var(--c-primary);
}
.module h4 {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px 6px;
  margin: 0 0 2px 2px;
  font-family: 'Orbitron', sans-serif;
  font-size: 8px;
  font-weight: 900;
  letter-spacing: 0.18em;
  color: var(--text-head);
}
.wt-wave {
  font-family: 'VT323', monospace;
  font-size: 12px;
  font-weight: 400;
  letter-spacing: 0.04em;
  color: var(--c-accent);
  white-space: nowrap;
}
.chip {
  padding: 0 5px;
  border-radius: 2px;
  font-family: 'VT323', monospace;
  font-size: 12px;
  letter-spacing: 0.08em;
  line-height: 13px;
  color: var(--ink-dim);
  background: #111;
  border: 1px solid #000;
}
.chip.on {
  color: var(--c-secondary);
  text-shadow: 0 0 4px color-mix(in srgb, var(--c-secondary) 70%, transparent);
}
/* a knob whose switch is off (FM, SCAN, VOID's RESID): it still turns, dimmed */
.module .dim {
  opacity: 0.45;
}
/* a section switched off (GRAIN): its knobs still work, dimmed */
.module.off > .row {
  opacity: 0.45;
}
.row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-around;
}
/* narrow panels (the rack's three slots): one row of grain knobs, icon-only footer buttons */
.panel {
  container-type: inline-size;
}
@container (max-width: 440px) {
  .module.wide .row :deep(.knob) {
    width: calc(var(--size) + 2px);
  }
  .module.wide .row :deep(.label) {
    font-size: 6px;
    letter-spacing: 0;
  }
  .footer .lbl {
    display: none;
  }
  /* the scope above the name and tags, each the panel's width */
  .panel.wide .top {
    flex-direction: column;
    align-items: stretch;
  }
  .panel.wide .fields {
    flex: none;
  }
}
.module.folded {
  align-self: flex-start;
}
.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.vco .sub {
  font-family: 'VT323', monospace;
  font-size: 12px;
  font-weight: 400;
  letter-spacing: 0.04em;
  color: var(--text-mute);
}
.slot {
  padding: 3px 0 4px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.slot-top {
  display: flex;
  align-items: center;
  gap: 6px;
}
.slot .num {
  font-family: 'Orbitron', sans-serif;
  font-size: 10px;
  font-weight: 900;
  color: var(--c-accent);
}
.picker {
  flex: 1;
  min-width: 0;
}
.picker :deep(.v-field) {
  font-family: 'VT323', monospace;
  font-size: 16px;
  background: var(--lcd-bg);
  color: var(--c-secondary);
}
.add-vco {
  margin-top: 4px;
}
.badge {
  margin-left: 2px;
  padding: 0 4px;
  border-radius: 6px;
  font-family: 'VT323', monospace;
  font-size: 13px;
  line-height: 13px;
  color: #111;
  background: var(--c-primary);
}
.cap {
  align-items: center;
  gap: 6px;
  min-height: 52px;
}
.cap-meter {
  width: 64px;
  height: 8px;
  border-radius: 2px;
  background: #0a0a0a;
  border: 1px solid #000;
  overflow: hidden;
}
.cap-meter i {
  display: block;
  height: 100%;
  background: var(--c-secondary);
  box-shadow: 0 0 6px var(--c-secondary);
  transition: width 60ms linear;
}
.cap-err {
  margin: 4px 0 0;
  font-family: 'VT323', monospace;
  font-size: 13px;
  color: var(--c-error, #f55);
}
.type-menu {
  display: grid;
  grid-template-columns: repeat(3, auto);
  gap: 4px;
  padding: 6px;
  border-radius: 6px;
  background: linear-gradient(180deg, var(--panel-hi), var(--panel-lo));
  border: 1px solid #000;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.7);
}
.type-menu button {
  padding: 2px 8px;
  border-radius: 2px;
  font-family: 'VT323', monospace;
  font-size: 15px;
  color: var(--ink-mute);
  background: #111;
  border: 1px solid #000;
}
.type-menu button.g3 {
  color: var(--text);
}
.type-menu button.on {
  color: var(--c-secondary);
  text-shadow: 0 0 4px color-mix(in srgb, var(--c-secondary) 70%, transparent);
}
.preset-menu {
  width: 260px;
  padding: 8px;
  border-radius: 6px;
  background: linear-gradient(180deg, var(--panel-hi), var(--panel-lo));
  border: 1px solid #000;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.7);
  font-family: 'VT323', monospace;
}
.pm-row {
  display: flex;
  gap: 6px;
  margin-bottom: 6px;
}
.pm-input {
  flex: 1;
  min-width: 0;
  padding: 0 6px;
  border-radius: 3px;
  font-family: 'VT323', monospace;
  font-size: 17px;
  color: var(--c-primary);
  background: var(--lcd-bg);
  border: 1px solid #000;
  outline: none;
}
.pm-empty,
.pm-hint {
  padding: 4px 2px;
  font-size: 14px;
  color: var(--text-mute);
}
.pm-item {
  display: flex;
  align-items: center;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.pm-load {
  flex: 1;
  padding: 3px 4px;
  text-align: left;
  font-family: 'VT323', monospace;
  font-size: 18px;
  color: var(--c-secondary);
  text-transform: uppercase;
}
.pm-load:hover {
  background: color-mix(in srgb, var(--c-secondary) 8%, transparent);
}
.pm-del {
  padding: 0 4px;
  color: var(--text-mute);
}
.pm-del:hover {
  color: var(--c-danger);
}
.mode {
  min-width: 108px;
}
.leds {
  display: inline-flex;
  gap: 2px;
  margin-right: 2px;
}
.leds i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #3a1a08;
}
.leds i.on {
  background: var(--c-primary);
  box-shadow: 0 0 5px var(--c-primary);
}
.blink {
  animation: blink 0.6s steps(2) infinite;
}
@keyframes blink {
  50% {
    color: #111;
    background: var(--c-primary);
  }
}
</style>
