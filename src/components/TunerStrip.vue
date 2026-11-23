<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Sound } from '../types'
import { readSound, SCOPE_SAMPLES, soundRate, soundSounding, watchSound } from '../audio/engine'
import { midiNoteName } from '../lib/format'
import { centsOff, IN_TUNE, TUNER_HIGH, TUNER_LOW, tunerReading } from '../lib/play/tuner'

/**
 * The VCO's TUNER (ControlPanel's TUNER module): the note its live output holds, drawn as an EKG -- a trace scrolling
 * left, its height how far the reading is from the note chosen (±1 semitone across the strip; past that it rides the
 * edge) -- with the reading's note and cents beside it; the note chooser (A-1..C9, or NEAREST: lib/play/tuner.ts); and
 * AUTO, which retunes each clip the VCO's garden or wave prompt makes onto that note as soon as it's made (the audio
 * itself, resampled: soundTools makeSound), so every new take arrives in tune.
 */
const props = defineProps<{ sound: Sound; hue: number }>()
const s = computed(() => props.sound.settings)
const NOTES = Array.from({ length: TUNER_HIGH - TUNER_LOW + 1 }, (_, i) => TUNER_HIGH - i)
/** the note chosen; null: NEAREST -- each reading against whichever note it's closest to (a chromatic tuner) */
const NEAREST = -1
const chosen = computed({
  get: () => (s.value.tunerNote == null ? NEAREST : Math.min(TUNER_HIGH, Math.max(TUNER_LOW, Math.round(s.value.tunerNote)))),
  set: (v: number) => (s.value.tunerNote = v === NEAREST ? undefined : Math.min(TUNER_HIGH, Math.max(TUNER_LOW, Math.round(v)))),
})
const fixed = computed(() => (chosen.value === NEAREST ? null : chosen.value))
/** the note a reading is measured against */
const noteFor = (m: number) => fixed.value ?? Math.round(m)
/** ‹ › and the wheel: from NEAREST they start at the note heard (else middle C) */
function step(d: number) {
  const from = fixed.value ?? (latest.value !== null ? Math.round(latest.value) : 60)
  chosen.value = Math.min(TUNER_HIGH, Math.max(TUNER_LOW, from + (fixed.value === null ? 0 : d)))
}
const auto = computed({ get: () => !!s.value.tunerAuto, set: (v: boolean) => (s.value.tunerAuto = v) })
/** a turn of the wheel over the note: a semitone */
function wheel(e: WheelEvent) {
  e.preventDefault()
  step(e.deltaY < 0 ? 1 : -1)
}

// ── the readings: ~12 a second, the last 15 s of them (NaN: no reading) ──
const READS_PER_S = 12
const HISTORY = READS_PER_S * 15
const history = new Float32Array(HISTORY).fill(NaN)
let head = 0
const latest = ref<number | null>(null)
const buf = new Float32Array(SCOPE_SAMPLES)
let unwatch: (() => void) | null = null
watch(
  () => props.sound.id,
  (id) => {
    unwatch?.()
    unwatch = watchSound(id)
    history.fill(NaN)
  },
  { immediate: true },
)

let lastRead = 0
let raf = 0
function tick(now: number) {
  raf = requestAnimationFrame(tick)
  if (now - lastRead < 1000 / READS_PER_S) return
  lastRead = now
  const got = readSound(props.sound.id, buf)
  const r = got > 0 && soundSounding(props.sound.id) ? tunerReading(buf, soundRate()) : null
  history[head] = r ? r.midi : NaN
  head = (head + 1) % HISTORY
  latest.value = r ? r.midi : null
  draw()
}

// ── the EKG ──
const cv = ref<HTMLCanvasElement>()
const SPAN = 100 // cents from the note to the strip's edge
function draw() {
  const c = cv.value
  if (!c) return
  const dpr = Math.min(2, devicePixelRatio || 1)
  const W = c.clientWidth
  const H = c.clientHeight
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
    c.width = Math.round(W * dpr)
    c.height = Math.round(H * dpr)
  }
  const g = c.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.globalCompositeOperation = 'source-over'
  g.fillStyle = '#04100a'
  g.fillRect(0, 0, W, H)
  const yOf = (cents: number) => H / 2 - (Math.max(-SPAN, Math.min(SPAN, cents)) / SPAN) * (H / 2 - 3)
  // the grid: the note (bright), ±50 cents, and time ticks every second scrolling with the trace
  g.strokeStyle = 'rgba(125,255,154,0.12)'
  g.lineWidth = 1
  for (const c50 of [-50, 50]) {
    g.beginPath()
    g.moveTo(0, yOf(c50) + 0.5)
    g.lineTo(W, yOf(c50) + 0.5)
    g.stroke()
  }
  const dx = W / (HISTORY - 1)
  const shift = (head % READS_PER_S) * dx
  for (let x = W + shift - READS_PER_S * dx; x > 0; x -= READS_PER_S * dx) {
    g.beginPath()
    g.moveTo(Math.round(x) + 0.5, 0)
    g.lineTo(Math.round(x) + 0.5, H)
    g.stroke()
  }
  g.strokeStyle = 'rgba(125,255,154,0.35)'
  g.beginPath()
  g.moveTo(0, H / 2 + 0.5)
  g.lineTo(W, H / 2 + 0.5)
  g.stroke()
  // the trace, oldest at the left; a gap where there was no reading
  g.save()
  g.lineWidth = 1.6
  g.lineJoin = 'round'
  g.shadowColor = 'rgba(125,255,154,0.8)'
  g.shadowBlur = 6
  g.strokeStyle = '#7dff9a'
  g.beginPath()
  let pen = false
  let lastX = 0
  let lastY = 0
  for (let k = 0; k < HISTORY; k++) {
    const m = history[(head + k) % HISTORY]
    if (Number.isNaN(m)) {
      pen = false
      continue
    }
    const x = k * dx
    const y = yOf(centsOff(m, noteFor(m)))
    if (pen) g.lineTo(x, y)
    else g.moveTo(x, y)
    pen = true
    lastX = x
    lastY = y
  }
  g.stroke()
  // the newest reading: a bright blip
  if (latest.value !== null) {
    g.fillStyle = '#eafff0'
    g.beginPath()
    g.arc(lastX, lastY, 2.5, 0, Math.PI * 2)
    g.fill()
  }
  g.restore()
}

// ── the readout ──
const reading = computed(() => {
  const m = latest.value
  if (m === null) return { note: '—', cents: '', state: 'none' as const }
  const near = Math.round(m)
  const c = Math.round((m - near) * 100)
  const off = centsOff(m, noteFor(m))
  return {
    note: midiNoteName(near),
    cents: `${c > 0 ? '+' : ''}${c}¢`,
    state: Math.abs(off) <= IN_TUNE ? ('in' as const) : Math.abs(off) <= 50 ? ('near' as const) : ('far' as const),
  }
})
const offTitle = computed(() => {
  const m = latest.value
  if (m === null) return 'No pitch heard: play the VCO (a dense grain cloud or noise has none)'
  const off = Math.round(centsOff(m, noteFor(m)))
  return `${off === 0 ? 'On' : `${Math.abs(off)} cents ${off > 0 ? 'sharp of' : 'flat of'}`} ${midiNoteName(noteFor(m))}`
})

onMounted(() => (raf = requestAnimationFrame(tick)))
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  unwatch?.()
})
</script>

<template>
  <div class="tuner">
    <canvas ref="cv" class="ekg" :title="`The note the VCO plays, over the last 15 s: the middle line is ${fixed === null ? 'the nearest note' : midiNoteName(fixed)}, the edges a semitone either side`" />
    <div class="side">
      <div class="read" :class="reading.state" :title="offTitle">
        <b>{{ reading.note }}</b><small>{{ reading.cents }}</small>
      </div>
      <div class="pick">
        <button :disabled="fixed !== null && fixed <= TUNER_LOW" title="A semitone down" @click="step(-1)">‹</button>
        <select v-model.number="chosen" title="The note to tune to (A-1 … C9), or NEAREST: whichever note it's closest to — scroll over it to step" @wheel="wheel">
          <option :value="NEAREST">NEAREST</option>
          <option v-for="n in NOTES" :key="n" :value="n">{{ midiNoteName(n) }}</option>
        </select>
        <button :disabled="fixed !== null && fixed >= TUNER_HIGH" title="A semitone up" @click="step(1)">›</button>
      </div>
      <button
        class="auto"
        :class="{ on: auto }"
        :aria-pressed="auto"
        :title="auto ? `AUTO on: each new clip this VCO grows or prompts is retuned to ${fixed === null ? 'the nearest semitone' : `${midiNoteName(fixed)} (its nearest octave)`} as soon as it's made — click to stop` : `AUTO: retune each new clip this VCO grows or prompts to ${fixed === null ? 'the nearest semitone' : `${midiNoteName(fixed)} (its nearest octave)`} as soon as it's made`"
        @click="auto = !auto"
      >
        AUTO
      </button>
    </div>
  </div>
</template>

<style scoped>
.tuner {
  display: flex;
  gap: 6px;
  align-items: stretch;
}
/* a fixed size: the module never grows or shrinks with the row it lands in */
.ekg {
  flex: none;
  width: 190px;
  height: 52px;
  border-radius: 3px;
  border: 1px solid #000;
  box-shadow: inset 0 0 8px rgba(0, 0, 0, 0.8);
}
.side {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 92px;
}
.read {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 3px;
  height: 18px;
  font-family: 'VT323', monospace;
  color: var(--text-mute);
}
.read b {
  font-size: 18px;
  font-weight: 400;
  line-height: 18px;
}
.read small {
  font-size: 12px;
}
.read.in {
  color: #7dff9a;
  text-shadow: 0 0 6px rgba(125, 255, 154, 0.6);
}
.read.near {
  color: #ffd23e;
}
.read.far {
  color: #ff8a5c;
}
.pick {
  display: flex;
  align-items: center;
  height: 16px;
}
.pick button {
  width: 13px;
  height: 16px;
  padding: 0;
  border: 0;
  font-size: 13px;
  line-height: 14px;
  color: var(--ink-mute);
  background: none;
}
.pick button:disabled {
  opacity: 0.3;
}
.pick select {
  flex: 1;
  min-width: 0;
  height: 16px;
  padding: 0 2px;
  border-radius: 2px;
  font-family: 'VT323', monospace;
  font-size: 14px;
  text-align: center;
  color: var(--c-primary);
  background: var(--lcd-bg);
  border: 1px solid #000;
  outline: none;
}
.pick select option {
  color: #000;
}
.auto {
  height: 15px;
  padding: 0;
  border-radius: 2px;
  font-family: 'Orbitron', sans-serif;
  font-size: 7.5px;
  font-weight: 900;
  letter-spacing: 0.16em;
  color: var(--ink-mute);
  background: #111;
  border: 1px solid #000;
}
.auto.on {
  color: #05030a;
  background: #7dff9a;
  box-shadow: 0 0 6px rgba(125, 255, 154, 0.5);
}
</style>
