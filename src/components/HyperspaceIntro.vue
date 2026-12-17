<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useAi } from '../lib/ai/store'
import { useBoard } from '../stores/board'
import { fmtBytes, TAB_SOUND_MODEL } from '../lib/ai/soundModels'
import { errorMessage } from '../lib/ai/types'
import { activeVoices, getCtx, resume } from '../audio/engine'

/**
 * The web version's first start: a hyperspace splash.
 *   WARP    the stars racing at you, streaking (the canvas here)
 *   REVEAL  pulling back to show the Night Shift freighter against the nebula
 *   HUD     "PREPARING FOR THE JUMP TO HYPERSPACE", a meter counting down Stable Audio 3 Small Music's download (it
 *           downloads and loads by itself), and ENGAGE HYPERSPACE -- the click the browser needs before it plays sound
 *   JUMP    play Voyage on middle C as soon as the board is ready. The model can finish loading while it plays.
 * SKIP leaves at once (stopping the download). App.vue shows it once (ssb:intro-done), or with ?intro in the URL.
 */
const emit = defineEmits<{ done: []; reveal: [] }>()
const ai = useAi()
const board = useBoard()
const MODEL = TAB_SOUND_MODEL
const timers: ReturnType<typeof setTimeout>[] = []
type Phase = 'warp' | 'reveal' | 'hud' | 'jump' | 'out'
const phase = ref<Phase>('warp')
const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// ── the warp: stars in 3D racing at the eye, each drawn as the streak it made since the last frame ──
const canvas = ref<HTMLCanvasElement>()
const STARS = 1100
const stars = Array.from({ length: STARS }, () => ({ x: 0, y: 0, z: 0, pz: 0, hue: 0 }))
function seat(s: (typeof stars)[number], far = false) {
  const a = Math.random() * Math.PI * 2
  const r = 0.04 + Math.random() ** 0.7 * 1.6
  s.x = Math.cos(a) * r
  s.y = Math.sin(a) * r
  s.z = far ? 0.2 + Math.random() * 3.8 : 4
  s.pz = s.z
  s.hue = Math.random() < 0.18 ? 200 + Math.random() * 60 : Math.random() < 0.08 ? 320 : 220
}
stars.forEach((s) => seat(s, true))
let speed = 0.15
let raf = 0
let last = performance.now()
let flash = 0
function frame(now: number) {
  raf = requestAnimationFrame(frame)
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  const c = canvas.value
  if (!c) return
  // Release the warp buffer while the ship fills the screen.
  if (phase.value === 'hud') {
    if (c.width > 1) c.width = c.height = 1
    return
  }
  // (streaks are soft: no need for the full retina buffer)
  const dpr = Math.min(1.25, devicePixelRatio || 1)
  const w = c.clientWidth
  const h = c.clientHeight
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr)
    c.height = Math.round(h * dpr)
  }
  const g = c.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  // the speed each phase wants, eased toward
  const want = phase.value === 'warp' ? 2.6 : phase.value === 'reveal' ? 1.1 : 9
  speed += (want - speed) * Math.min(1, dt * (phase.value === 'jump' ? 0.9 : 1.6))
  // trails: the faster, the longer the old frame lingers
  g.fillStyle = `rgba(2, 1, 10, ${Math.max(0.18, 0.75 - speed * 0.07)})`
  g.fillRect(0, 0, w, h)
  const cx = w / 2
  const cy = h * 0.42
  const f = Math.max(w, h) * 0.55
  g.lineCap = 'round'
  for (const s of stars) {
    s.pz = s.z
    s.z -= speed * dt * 1.6
    if (s.z <= 0.03) {
      seat(s)
      continue
    }
    const x = cx + (s.x / s.z) * f
    const y = cy + (s.y / s.z) * f
    const px = cx + (s.x / s.pz) * f
    const py = cy + (s.y / s.pz) * f
    if (x < -50 || x > w + 50 || y < -50 || y > h + 50) {
      seat(s)
      continue
    }
    const near = 1 - s.z / 4
    g.strokeStyle = `hsla(${s.hue}, 90%, ${70 + near * 30}%, ${0.25 + near * 0.75})`
    g.lineWidth = 0.4 + near * near * 2.6
    g.beginPath()
    g.moveTo(px, py)
    g.lineTo(x, y)
    g.stroke()
  }
  // the jump's white-out
  if (phase.value === 'jump') flash = Math.min(1, flash + dt * 1.4)
  if (flash > 0) {
    const r = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.7)
    r.addColorStop(0, `rgba(255,255,255,${flash})`)
    r.addColorStop(1, `rgba(170,200,255,${flash * 0.6})`)
    g.fillStyle = r
    g.fillRect(0, 0, w, h)
  }
}

// ── the HUD's caption, typed out ──
const CAPTION = 'PREPARING FOR THE JUMP TO HYPERSPACE'
const typed = ref('')
let typer: ReturnType<typeof setInterval> | undefined
function typeCaption() {
  let n = 0
  typer = setInterval(() => {
    typed.value = CAPTION.slice(0, ++n)
    if (n >= CAPTION.length) clearInterval(typer)
  }, reduced ? 5 : 45)
}

// ── the model: downloaded and loaded by itself; the meter counts it down ──
const st = computed(() => ai.soundStatus)
const task = computed(() => (st.value?.task?.model === MODEL ? st.value.task : null))
const loaded = computed(() => st.value?.loaded?.id === MODEL && !task.value)
const failed = ref('')
const rate = reactive({ at: 0, done: 0, bps: 0 })
watch(
  () => task.value?.done ?? 0,
  (done) => {
    const now = performance.now()
    if (rate.at && done > rate.done) {
      const bps = ((done - rate.done) * 1000) / (now - rate.at)
      rate.bps = rate.bps ? rate.bps * 0.85 + bps * 0.15 : bps
    }
    rate.at = now
    rate.done = done
  },
)
const progress = computed(() => {
  if (loaded.value) return 1
  const t = task.value
  if (!t) return 0
  if (t.kind === 'download') return 0.92 * (t.progress ?? 0)
  return 0.95
})
const eta = computed(() => {
  const t = task.value
  if (!t || t.kind !== 'download' || !t.total || !rate.bps) return ''
  const s = Math.max(0, Math.round((t.total - t.done) / rate.bps))
  return s >= 60 ? `T-${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `T-0:${String(s).padStart(2, '0')}`
})
const meterLine = computed(() => {
  if (failed.value) return `HYPERDRIVE FAULT · ${failed.value}`
  if (loaded.value) return 'HYPERDRIVE CHARGED'
  const t = task.value
  if (!t) return 'CALIBRATING NAV COMPUTER'
  if (t.kind === 'download') return `DOWNLOADING HYPERDRIVE CORE · ${fmtBytes(t.done)} / ${t.total ? fmtBytes(t.total) : '?'}`
  return 'SPINNING UP CORE'
})
const SEGMENTS = 32
/** where it runs, once it does (WebGPU or CPU) */
const backend = computed(() => (st.value?.loaded && st.value.backend ? String(st.value.backend).toUpperCase() : 'CORE'))
async function prepare() {
  failed.value = ''
  ai.settings.sound.model = MODEL
  await ai.pollSound()
  if (st.value?.loaded?.id === MODEL) return
  await ai.loadSound()
}
// a failure (the task gone, an error left for this model)
watch(
  () => [ai.soundError, st.value?.error?.model === MODEL && !task.value ? st.value.error.message : ''] as const,
  ([a, b]) => {
    const why = a || b
    if (why && why !== 'cancelled' && !loaded.value) {
      failed.value = why
      // (a few tries by itself, a little later each time; RETRY after that)
      if (autoTries < 3 && phase.value !== 'out') {
        autoTries++
        timers.push(setTimeout(() => void prepare().catch((e) => (failed.value = errorMessage(e))), 4000 * autoTries))
      }
    }
  },
)
let autoTries = 0

// ── ENGAGE: the click that lets the page play sound; the starter clips are bundled ──
const engaged = ref(false)
function engage() {
  engaged.value = true
  void getCtx().resume()
  resume()
}
const launchNote = ref('')
let launched = false
watch(
  () => engaged.value && board.loaded && phase.value !== 'out',
  (go) => go && !launched && void jump(),
)
async function jump() {
  launched = true
  phase.value = 'jump'
  try {
    launchNote.value = 'JUMP'
    const p = await board.ensureVoyage()
    board.selectPatch(p.id)
    board.master.hold = true
    for (let k = 0; k < 4; k++) {
      board.noteOn(60, 0.8)
      board.noteOff(60)
      await new Promise((r) => setTimeout(r, 350))
      if (activeVoices.value.length) break
    }
  } catch (e) {
    launchNote.value = `COURSE ABORTED · ${errorMessage(e)}`
    await new Promise((r) => setTimeout(r, 2500))
  }
  finish()
}
function finish() {
  try {
    localStorage.setItem('ssb:intro-done', '1')
  } catch {
    /* shown again next time */
  }
  phase.value = 'out'
  // (the app under it drawn again, to fade into)
  emit('reveal')
  setTimeout(() => emit('done'), reduced ? 50 : 1100)
}
function skip() {
  if (task.value?.kind === 'download') void ai.cancelSound()
  finish()
}

// ── the timeline ──
onMounted(() => {
  ai.watchSound(true)
  void prepare().catch((e) => (failed.value = errorMessage(e)))
  raf = requestAnimationFrame(frame)
  timers.push(setTimeout(() => (phase.value = 'reveal'), reduced ? 200 : 2600))
  timers.push(
    setTimeout(() => {
      if (phase.value === 'reveal') phase.value = 'hud'
      typeCaption()
    }, reduced ? 400 : 5200),
  )
})
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  timers.forEach(clearTimeout)
  clearInterval(typer)
  ai.watchSound(false)
})
const showHud = computed(() => phase.value === 'hud' || phase.value === 'jump')
</script>

<template>
  <div class="intro" :class="[`p-${phase}`, { reduced }]" role="dialog" aria-label="SSB: preparing for the jump to hyperspace">
    <canvas ref="canvas" class="warp" />
    <div v-if="phase !== 'warp'" class="approach" aria-hidden="true">
      <img src="../assets/voyage/1980.webp" alt="" />
    </div>

    <div v-if="showHud" class="hud">
      <div class="dim" />
      <div class="scan" />
      <div class="roll" />
      <div class="corner tl" /><div class="corner tr" /><div class="corner bl" /><div class="corner br" />
      <div class="telemetry left">
        <p>SSB NAV-80 · ONLINE</p>
        <p>SECTOR 0x1F4 · LOCK</p>
        <p :class="{ ok: loaded }">CORE {{ loaded ? 'CHARGED' : task ? 'CHARGING' : 'STANDBY' }}</p>
        <p :class="{ ok: engaged }">PILOT {{ engaged ? 'ENGAGED' : 'AWAITING' }}</p>
      </div>
      <div class="telemetry right">
        <p>VCO ARRAY 3/3</p>
        <p>{{ backend }} · LINK</p>
        <p>DRIFT 0.00042</p>
        <p class="blink">REC ●</p>
      </div>

      <h1 class="caption">{{ typed }}<span class="cursor">█</span></h1>

      <div class="center">
        <button v-if="phase === 'hud' && !engaged" class="engage" @click="engage">
          <span>ENGAGE HYPERSPACE</span>
        </button>
        <p v-else-if="phase === 'hud'" class="standby">ENGAGED · LOADING VOYAGE</p>
        <p v-else class="standby jump">{{ launchNote }}</p>
      </div>

      <div class="meter">
        <div class="meter-head">
          <span>{{ meterLine }}</span>
          <span>{{ loaded ? '100' : Math.floor(progress * 100) }}%<template v-if="eta"> · {{ eta }}</template></span>
        </div>
        <div class="segs">
          <i v-for="k in SEGMENTS" :key="k" :class="{ lit: k <= Math.round(progress * SEGMENTS), hot: k === Math.round(progress * SEGMENTS) && !loaded }" />
        </div>
        <button v-if="failed" class="retry" @click="prepare">RETRY</button>
      </div>
    </div>

    <button v-if="phase !== 'out' && phase !== 'jump'" class="skip" @click="skip">SKIP INTRO ›</button>
  </div>
</template>

<style scoped>
.intro {
  --hud: #ff5a3c;
  --hud-hi: #ffd2c4;
  --hud-dim: rgba(255, 90, 60, 0.45);
  position: fixed;
  inset: 0;
  z-index: 5000;
  overflow: hidden;
  background: #02010a;
  font-family: 'Share Tech Mono', 'VT323', ui-monospace, monospace;
  color: var(--hud);
  isolation: isolate;
  transition: opacity 1s ease;
}
.intro.p-out {
  opacity: 0;
  pointer-events: none;
}
.warp {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
}
/* the jump: the stars come back over the ship */
.p-jump .warp,
.p-out .warp {
  z-index: 3;
}
.approach {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  background: #03060a url('../assets/voyage/cloud.webp') center / cover;
  transform-origin: 50% 26%;
  animation: pullback 2.6s cubic-bezier(0.16, 0.8, 0.24, 1) both;
}
.approach img {
  position: absolute;
  top: 23%;
  left: 50%;
  width: 54%;
  height: 29%;
  transform: translate(-50%, -50%);
  object-fit: contain;
  filter: drop-shadow(0 8px 24px #01070eaa);
}
.p-hud .approach {
  animation: none;
}
.p-jump .approach,
.p-out .approach {
  animation: punch 3.2s cubic-bezier(0.7, 0, 0.84, 0) both;
}
@keyframes pullback {
  from {
    transform: scale(3.6);
    opacity: 0;
    filter: blur(6px) brightness(1.8);
  }
  35% {
    opacity: 1;
  }
  to {
    transform: scale(1);
    opacity: 1;
    filter: none;
  }
}
@keyframes punch {
  from {
    transform: scale(1);
  }
  to {
    transform: scale(4.5);
    filter: blur(4px) brightness(2.2);
    opacity: 0.2;
  }
}
/* ── the HUD ── */
.hud {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  text-shadow: 0 0 6px var(--hud);
}
.dim {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 60% 26% at 50% 50%, rgba(2, 1, 10, 0.72), transparent 100%),
    linear-gradient(0deg, rgba(2, 1, 10, 0.75) 0%, transparent 26%);
}
.scan {
  /* scanlines: still (an animated background would repaint the whole layer every frame) */
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.16) 0 1px, transparent 1px 3px);
  pointer-events: none;
}
/* the slow roll: a band moved by transform, on its own layer */
.roll {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 30%;
  background: linear-gradient(180deg, transparent, rgba(255, 90, 60, 0.05), transparent);
  will-change: transform;
  animation: roll 6s linear infinite;
  pointer-events: none;
}
@keyframes roll {
  from {
    transform: translateY(-100%);
  }
  to {
    transform: translateY(340%);
  }
}
@keyframes hud-on {
  0% {
    opacity: 0;
  }
  50% {
    opacity: 1;
  }
  60% {
    opacity: 0.2;
  }
  100% {
    opacity: 1;
  }
}
@keyframes roll {
  from {
    background-position: 0 0, 0 -30%;
  }
  to {
    background-position: 0 0, 0 130%;
  }
}
.corner {
  position: absolute;
  width: 42px;
  height: 42px;
  border: 2px solid var(--hud);
}
.corner.tl {
  top: 22px;
  left: 22px;
  border-right: 0;
  border-bottom: 0;
}
.corner.tr {
  top: 22px;
  right: 22px;
  border-left: 0;
  border-bottom: 0;
}
.corner.bl {
  bottom: 22px;
  left: 22px;
  border-right: 0;
  border-top: 0;
}
.corner.br {
  bottom: 22px;
  right: 22px;
  border-left: 0;
  border-top: 0;
}
.telemetry {
  position: absolute;
  top: 36px;
  font-size: 13px;
  line-height: 1.5;
  letter-spacing: 0.12em;
  color: var(--hud-dim);
}
.telemetry p {
  margin: 0;
}
.telemetry .ok {
  color: #7dff9a;
  text-shadow: 0 0 8px rgba(125, 255, 154, 0.6);
}
.telemetry.left {
  left: 76px;
}
.telemetry.right {
  right: 76px;
  text-align: right;
}
.blink {
  /* (blinkers on their own layers: a blink painted into its parent repaints that parent forever, and on a busy GPU the
     parent -- the caption -- could go undrawn) */
  display: inline-block;
  will-change: opacity;
  animation: blink 1s steps(2) infinite;
}
@keyframes blink {
  50% {
    opacity: 0;
  }
}
.caption {
  position: absolute;
  left: 50%;
  top: 47%;
  width: min(92vw, 1100px);
  margin: 0;
  transform: translate(-50%, -50%);
  font-family: inherit;
  font-weight: 400;
  font-size: clamp(20px, 3.4vw, 44px);
  letter-spacing: 0.16em;
  text-align: center;
  color: var(--hud-hi);
}
.cursor {
  display: inline-block;
  margin-left: 4px;
  will-change: opacity;
  animation: blink 0.8s steps(2) infinite;
}
@keyframes flicker {
  0%,
  100% {
    opacity: 1;
  }
  92% {
    opacity: 1;
  }
  93% {
    opacity: 0.55;
  }
  94% {
    opacity: 1;
  }
  97% {
    opacity: 0.8;
  }
}
.center {
  position: absolute;
  left: 50%;
  top: 60%;
  transform: translate(-50%, -50%);
  pointer-events: auto;
}
.engage {
  position: relative;
  padding: 16px 38px;
  font-family: inherit;
  font-size: clamp(16px, 2vw, 22px);
  letter-spacing: 0.3em;
  color: #fff;
  background: rgba(255, 70, 40, 0.12);
  border: 2px solid var(--hud);
  clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px);
  text-shadow: 0 0 10px var(--hud);
  box-shadow:
    inset 0 0 22px rgba(255, 70, 40, 0.35),
    0 0 26px rgba(255, 70, 40, 0.4);
  cursor: pointer;
}
.engage::before {
  /* the pulse: a glow fading in and out (opacity runs on the compositor: no repaint) */
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse at center, rgba(255, 90, 60, 0.45), transparent 70%);
  will-change: opacity;
  animation: pulse 1.6s ease-in-out infinite;
  pointer-events: none;
}
.engage span {
  position: relative;
}
.engage:hover {
  background: rgba(255, 70, 40, 0.3);
}
.engage:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 4px;
}
@keyframes pulse {
  from,
  to {
    opacity: 0.25;
  }
  50% {
    opacity: 1;
  }
}
.standby {
  margin: 0;
  font-size: clamp(14px, 1.6vw, 18px);
  letter-spacing: 0.24em;
  white-space: nowrap;
  color: var(--hud-hi);
  animation: blink 1.2s steps(2) infinite;
}
.standby.jump {
  animation: none;
}
.meter {
  position: absolute;
  left: 50%;
  bottom: 9%;
  width: min(86vw, 720px);
  transform: translateX(-50%);
  pointer-events: auto;
}
.meter-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 8px;
  font-size: clamp(11px, 1.3vw, 14px);
  letter-spacing: 0.14em;
}
.meter-head span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.segs {
  display: grid;
  grid-template-columns: repeat(32, 1fr);
  gap: 3px;
  padding: 4px;
  border: 1px solid var(--hud-dim);
}
.segs i {
  height: 14px;
  background: rgba(255, 90, 60, 0.1);
  transform: skewX(-18deg);
}
.segs i.lit {
  background: var(--hud);
  box-shadow: 0 0 8px var(--hud);
}
.segs i.hot {
  will-change: opacity;
  animation: blink 0.5s steps(2) infinite;
}
.retry {
  margin-top: 10px;
  padding: 4px 14px;
  font-family: inherit;
  letter-spacing: 0.2em;
  color: var(--hud-hi);
  background: none;
  border: 1px solid var(--hud);
  cursor: pointer;
}
.skip {
  position: absolute;
  right: 28px;
  bottom: 26px;
  z-index: 6;
  padding: 4px 8px;
  font-family: inherit;
  font-size: 12px;
  letter-spacing: 0.2em;
  color: rgba(255, 255, 255, 0.45);
  background: none;
  border: 0;
  cursor: pointer;
}
.skip:hover {
  color: #fff;
}
@media (max-width: 700px) {
  .telemetry {
    display: none;
  }
}
</style>
