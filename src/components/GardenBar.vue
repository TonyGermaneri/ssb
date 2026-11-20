<script setup lang="ts">
import { computed } from 'vue'
import { useGarden } from '../stores/garden'
import { CLIP_MAX, CLIP_MIN, CLIP_SECONDS, clipSecondsOf, FADE_MAX, OFFSET_MAX } from '../lib/garden/garden'
import type { PatchSlot } from '../types'
import Knob from './Knob.vue'
import VcoMenu from './VcoMenu.vue'

/**
 * A VCO's PROMPT GARDEN in its title bar (the PLAY column's and the VCO tab's): XFADE, OFFSET and LOOPS as small knobs;
 * the grow toggle (the automation icon the pads' growth uses, green while it grows, filling as a clip is made) between
 * ◀ ▶, which step back and forth through the clips it grew; ☰ beside it for the models (VcoMenu: the sound model, its download, the words to AVOID, and the word model);
 * ⏸ that holds its growth and 💾 that saves the clip playing. Each VCO's own (PatchSlot.garden); its rings are the
 * PLAY view's GARDEN pad. In PLAY (`play`) the VCO's VOL leads, and while it grows a green ↻ grows a new clip now.
 */
/** compact: ◀ GROW ☰ ▶ alone (the VOYAGE HUD's) */
const props = defineProps<{ x: PatchSlot; slot: number; play?: boolean; compact?: boolean }>()
const garden = useGarden()
const g = () => garden.gardenOf(props.slot)

// CLIP: how long a clip the model makes (its wave prompt's and its garden's), to a tenth of a second
const clip = computed({ get: () => clipSecondsOf(props.x.garden), set: (v: number) => { const x = g(); if (x) x.clipSeconds = Math.round(v * 10) / 10 } })
const loops = computed({ get: () => props.x.garden?.loops ?? 4, set: (v: number) => { const x = g(); if (x) x.loops = Math.round(v) } })
const offset = computed({ get: () => props.x.garden?.offset ?? 0, set: (v: number) => { const x = g(); if (x) x.offset = Math.round(v * 4) / 4 } })
const fade = computed({ get: () => props.x.garden?.fade ?? 0.08, set: (v: number) => { const x = g(); if (x) x.fade = v } })
const on = computed(() => !!props.x.garden?.on)
/** the VCO's own VOL (its layer's, as its control panel's) */
const volume = computed({ get: () => props.x.layer.settings.volume ?? 1, set: (v: number) => (props.x.layer.settings.volume = v) })
const fmtVol = (v: number) => `VOL ${Math.round(v * 100)}%`
const busy = computed(() => {
  const r = garden.runs.get(props.x.layer.id)
  return !!r && r.status === 'growing'
})
/** how far the clip being made has got (0..1), or null when none is being made */
const growing = computed(() => {
  const r = garden.runs.get(props.x.layer.id)
  if (!on.value || !r) return null
  return r.status === 'growing' ? r.genProgress : r.status === 'ready' ? 1 : null
})
const paused = computed(() => !!props.x.garden?.paused)
const canSave = computed(() => garden.canSave(props.slot))
const run = computed(() => garden.runs.get(props.x.layer.id))
/** what it's doing, for the toggle's tooltip */
const status = computed(() => {
  const g = props.x.garden
  const r = run.value
  if (!g?.on) return 'GROW: off — click to grow: new clips, made from the GARDEN pad\'s rings of words, stitch into this VCO as it plays'
  const now = g.history[0]?.prompt
  const tail = `${now ? `\nnow: ${now}` : ''}\nclick to stop growing`
  if (g.paused) return `GROW: paused — the clip playing loops on${tail}`
  if (r?.status === 'growing') return `GROW: making the next clip, ${Math.round(r.genProgress * 100)} % — ${r.growing}${tail}`
  if (r?.status === 'ready') return `GROW: the next clip is ready, in after ${g.loops} loop${g.loops === 1 ? '' : 's'}${tail}`
  if (r?.status === 'error') return `GROW: ⚠ ${r.note}${tail}`
  return `GROW: ${r?.started ? 'waiting for the model' : 'play the VCO: it grows while it sounds'}${tail}`
})
const failed = computed(() => !!props.x.garden?.on && run.value?.status === 'error')
function toggleGrow() {
  garden.setOn(props.slot, !on.value)
}

// ◀ ▶: the clips it grew
const nav = computed(() => {
  void props.x.layer.soundId
  return garden.takesOf(props.slot)
})
const canBack = computed(() => nav.value.at !== 0 && nav.value.takes.length > (nav.value.at < 0 ? 0 : 1))
const canFwd = computed(() => nav.value.at >= 0 && nav.value.at < nav.value.takes.length - 1)
const navTitle = (dir: -1 | 1) => {
  const { takes, at } = nav.value
  const t = takes[at < 0 ? (dir < 0 ? takes.length - 1 : -1) : at + dir]
  return t ? `${dir < 0 ? 'Back to the clip before' : 'On to the clip after'}: ${t.prompt} (${at + 1 + dir} of ${takes.length})` : dir < 0 ? 'No earlier clip' : 'No later clip'
}

function togglePause() {
  const x = g()
  if (x) x.paused = !x.paused
}

const fmtLoops = (v: number) => `LOOP ${Math.round(v)}×`
const fmtClip = (v: number) => `CLIP ${v < 10 ? v.toFixed(1) : Math.round(v)}s`
const fmtOffset = (v: number) => `OFS +${Number.isInteger(v) ? v : v.toFixed(2)}`
const fmtFade = (v: number) => `XF ${v < 1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(1)}s`}`
</script>

<template>
  <div class="gbar" :class="{ off: !on }" @click.stop>
    <Knob
      v-if="play"
      v-model="volume"
      class="mini vol"
      label="VOL — this VCO's level (its control panel's VOL)"
      :min="0"
      :max="1.5"
      :default="1"
      :size="16"
      :format="fmtVol"
    />
    <template v-if="!compact">
    <Knob
      v-model="fade"
      class="mini"
      label="XFADE — the crossfade a new clip comes in over (both heard on top of each other for that long; past a loop's length, several loops of each overlap)"
      :min="0.005"
      :max="FADE_MAX"
      curve="log"
      :default="0.08"
      :size="16"
      :format="fmtFade"
    />
    <Knob
      v-model="offset"
      class="mini"
      label="OFFSET — loops this VCO's swaps are pushed back by, so the VCOs don't all swap together"
      :min="0"
      :max="OFFSET_MAX"
      :default="0"
      :size="16"
      :format="fmtOffset"
    />
    <Knob
      v-model="loops"
      class="mini"
      label="LOOPS — passes of the clip before the next is stitched in"
      :min="1"
      :max="32"
      :step="1"
      :default="4"
      :size="16"
      :format="fmtLoops"
    />
    <Knob
      v-model="clip"
      class="mini"
      label="CLIP — how long a clip the sound model makes, for this VCO's wave prompt and its garden (each model caps it at its own longest: Stable Audio 3 in a browser tab, 30 s)"
      :min="CLIP_MIN"
      :max="CLIP_MAX"
      curve="log"
      :default="CLIP_SECONDS"
      :size="16"
      :format="fmtClip"
    />
    </template>
    <button class="pause nav" :disabled="!canBack" :title="navTitle(-1)" @click="garden.stepTake(slot, -1)">
      <v-icon size="13" icon="mdi-chevron-left" />
    </button>
    <button
      class="grow"
      :class="{ on, meter: growing !== null, failed }"
      :style="growing !== null ? { '--p': `${(growing * 100).toFixed(1)}%` } : undefined"
      :aria-pressed="on"
      :title="status"
      @click="toggleGrow"
    >
      <span class="fill" />
      <v-icon size="13" icon="mdi-chart-timeline-variant" />
    </button>
    <v-menu location="bottom end" :close-on-content-click="false" offset="4" :z-index="3000">
      <template #activator="{ props: act }">
        <button class="pause" v-bind="act" title="Models: this VCO's sound model (its wave prompt's and its garden's) and the word model — choose, download, delete"><v-icon size="13" icon="mdi-menu" /></button>
      </template>
      <VcoMenu :x="x" :slot="slot" />
    </v-menu>
    <button class="pause nav" :disabled="!canFwd" :title="navTitle(1)" @click="garden.stepTake(slot, 1)">
      <v-icon size="13" icon="mdi-chevron-right" />
    </button>
    <template v-if="!compact">
    <button
      v-if="play && on"
      class="pause grow-now"
      :class="{ busy }"
      :title="busy ? 'GROW NOW: a clip is being made — it goes in as soon as it is ready' : 'GROW NOW: the clip ready goes in at once, or a new one is made now and goes in as soon as it is'"
      @click="garden.growNowAndStitch(slot)"
    >
      <v-icon size="13" icon="mdi-refresh" />
    </button>
    <button
      class="pause"
      :class="{ on: paused }"
      :disabled="!on"
      :title="paused ? 'Growth paused: the clip playing loops on — click to grow again' : 'Pause growth: no new clips made or stitched in for this VCO'"
      @click="togglePause"
    >
      <v-icon size="12" :icon="paused ? 'mdi-play' : 'mdi-pause'" />
    </button>
    <button
      class="pause save"
      :disabled="!canSave"
      :title="canSave ? 'SAVE the clip playing into the samples for good (tagged generated); its prompt, seed and model are kept with the patch' : 'Nothing to save: no take playing, or it is saved already'"
      @click="garden.saveTake(slot)"
    >
      <v-icon size="12" icon="mdi-content-save" />
    </button>
    </template>
  </div>
</template>

<style scoped>
.gbar {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: 0 1 auto;
  min-width: 0;
}
.gbar.off .mini {
  opacity: 0.55;
}
.mini {
  flex-direction: row !important;
  width: auto !important;
  gap: 2px;
}
.mini :deep(.label) {
  display: none;
}
.mini :deep(.knob-body) {
  border-radius: 50%;
  box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.16);
}
.mini :deep(.readout) {
  white-space: nowrap;
  text-transform: none;
  font-family: 'VT323', monospace;
  font-size: 12px;
  line-height: 1;
  color: var(--ink-dim, #aaa);
}
.grow {
  position: relative;
  overflow: hidden;
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 18px;
  padding: 0;
  border-radius: 9px;
  color: var(--ink-mute);
  background: #111;
  border: 1px solid #000;
}
.grow .v-icon {
  position: relative;
}
.grow.on {
  color: #05030a;
  background: #7dff6a;
  box-shadow: 0 0 8px rgba(125, 255, 106, 0.5);
}
.grow.failed {
  background: #ff8a3e;
}
/* making a clip: the toggle is its progress meter, the green sweeping in from the left */
.grow.on.meter {
  color: #d8ffd0;
  background: #14301a;
}
.grow .fill {
  position: absolute;
  inset: 0;
  width: 0;
  background: linear-gradient(90deg, #3fae34, #7dff6a);
}
.grow.meter .fill {
  width: var(--p);
  transition: width 0.22s linear;
}
.grow.meter .v-icon {
  color: #f2fff0;
  filter: drop-shadow(0 1px 1px #000);
}
.nav {
  width: 14px;
  border-radius: 7px;
}
.pause {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 9px;
  color: var(--ink-mute);
  background: #111;
  border: 1px solid #000;
}
.pause.on {
  color: #05030a;
  background: #ffd23e;
  box-shadow: 0 0 8px rgba(255, 210, 62, 0.5);
}
.grow-now {
  color: #7dff6a;
  border-color: color-mix(in srgb, #7dff6a 40%, #000);
  box-shadow: 0 0 6px rgba(125, 255, 106, 0.35);
}
.grow-now:hover {
  color: #05030a;
  background: #7dff6a;
}
.grow-now.busy :deep(.v-icon) {
  animation: spin 1.2s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.gbar.off .mini.vol {
  opacity: 1;
}
.pause:disabled {
  opacity: 0.35;
}
/* a narrow title bar: the knobs alone (their arcs and tooltips still tell) */
@container (max-width: 430px) {
  .mini :deep(.readout) {
    display: none;
  }
}
</style>
