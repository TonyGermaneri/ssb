<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { hasAudio, readSound, SCOPE_SAMPLES, soundRate, soundSounding, stitch, watchSound } from '../audio/engine'
import { useBoard } from '../stores/board'
import { useGarden } from '../stores/garden'
import { padControl, type PadId } from '../lib/play/padControl'
import { ringPoint, setRingPoint } from '../lib/garden/garden'
import { VoyageSignal } from '../lib/voyage/signal'
import { OrbitCamera } from '../lib/voyage/camera'
import { Flight } from '../lib/voyage/flight'
import { LEVEL, Rig } from '../lib/voyage/rig'
import { DEFAULT_ERA, eraOf, ERAS, HEIGHT, UNIT, WIDTH } from '../lib/voyage/fleet'
import HullLighting from './voyage/HullLighting.vue'
import { Field, MAX_ROCKS, shipPose, type Port, type Rock } from '../lib/voyage/field'
import { DEEP, HIGHLIGHT, INK, SECTION_NAMES, SHIP_BOX, type Part } from '../lib/voyage/ship'
import { Space } from '../lib/voyage/space'
import { voyageFades } from '../lib/voyage/stitch'
import type { Sound } from '../types'
import Knob from './Knob.vue'
import PadSettings from './PadSettings.vue'
import GardenSettings from './GardenSettings.vue'
import PadLfoPanel from './PadLfoPanel.vue'
import { Air, grainTile } from '../lib/voyage/air'
import type { Point } from '../lib/play/pads'
import { dragPoint, filmPoint, gestureFor, readout } from '../lib/voyage/manipulation'
import GardenBar from './GardenBar.vue'

/**
 * VOYAGE: the PLAY view as a voyage, full screen (VCO 1's PERFORM settings choose it). The three VCOs' pads are the
 * controls on the hull. Rocks drift past, each carrying a sound from the filtered samples list.
 * When one drifts near its VCO's tractor port, the port locks
 * on, pulls it in, and the VCO takes its sound, crossfaded into whatever's sounding (as the garden stitches). A VCO
 * whose garden grows catches PODS instead: its next clip, in early. After a catch a port rests (GAP) before the next.
 * A click on a rock beams it in from wherever it is.
 *
 * Each control is a named assembly in the Blender mesh. Its settings, GROW
 * and LFO are available via Shift-click, leaving the hull unobstructed.
 */
const board = useBoard()
const garden = useGarden()

// ── the viewer's settings (theirs, not the patch's) ──
interface Prefs {
  era: string
  gap: number
  density: number
  fade: number
  amount: number
  trails: number
  steady: boolean
  fov: number
  beams: boolean[]
}
const KEY = 'ssb:voyage'
const DEFAULTS: Prefs = { era: DEFAULT_ERA, gap: 20, density: 0.5, fade: 3, amount: 0.85, trails: 0.6, steady: false, fov: 54, beams: [true, true, true] }
function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    // Restore only current controls so retired view settings disappear on save.
    const saved = Object.fromEntries(Object.keys(DEFAULTS).filter((k) => k in raw).map((k) => [k, raw[k]]))
    return { ...DEFAULTS, ...saved, beams: [0, 1, 2].map((i) => raw?.beams?.[i] !== false) }
  } catch {
    return { ...DEFAULTS, beams: [...DEFAULTS.beams] }
  }
}
const prefs = reactive(loadPrefs())
watch(
  prefs,
  () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs))
    } catch {
      /* a private window: not remembered */
    }
  },
  { deep: true, immediate: true },
)

// ── the ship ──
const era = computed(() => eraOf(prefs.era))
const camera = reactive(new OrbitCamera())
let flight = new Flight()
let rig = new Rig(era.value)
/** the sky's warp when the era changes (s since) */
let warpAt = -9
watch(
  era,
  () => {
    finish()
    leave()
    selection.fill(0)
    settingsFor.value = lfoFor.value = null
    flight = new Flight()
    rig = new Rig(era.value)
    warpAt = t
    field.rocks = []
  },
)
function stepEra(d: number) {
  const i = ERAS.findIndex((e) => e.id === era.value.id)
  prefs.era = ERAS[(i + d + ERAS.length) % ERAS.length].id
}

// ── the VCOs, as the ship needs them ──
const slots = computed(() => board.selectedPatch?.slots ?? [null, null, null])
const layerOf = (i: number): Sound | undefined => {
  const x = slots.value[i]
  return x ? board.layerSound(x.layer) : undefined
}
const signals = [new VoyageSignal(), new VoyageSignal(), new VoyageSignal()]
const scope = new Float32Array(SCOPE_SAMPLES)
const traces: (SVGPathElement | null)[] = []
function drawTrace(i: number) {
  const el = traces[i]
  if (!el) return
  const { wave } = signals[i]
  let d = 'M0 9H80'
  if (signals[i].level > 0.001) {
    d = ''
    for (let k = 0; k < 80; k++) {
      const y = 9 - (wave[Math.floor(k * wave.length / 80)] - 128) / 16
      d += (k ? 'L' : 'M') + k + ' ' + y.toFixed(1)
    }
  }
  if (el.getAttribute('d') !== d) el.setAttribute('d', d)
}

const controlFor = (i: number) => padControl({ sound: () => layerOf(i)!, bpm: () => board.bpm })
const controls = [0, 1, 2].map(controlFor)
// the plugin sends its voices' audio only while something wants it
let unwatch: (() => void)[] = []
watch(
  () => [0, 1, 2].map((i) => layerOf(i)?.id ?? ''),
  (ids, previous) => {
    // Never flush the last drag of one patch into the next patch's layer.
    if (previous) ids.forEach((id, i) => {
      if (id === previous[i]) return
      controls[i] = controlFor(i)
      if (gesture?.part?.vco === i) finish()
    })
    unwatch.forEach((u) => u())
    unwatch = ids.filter(Boolean).map((id) => watchSound(id))
  },
  { immediate: true },
)
// while the ship sails, every VCO's new sound crossfades in (the plugin reads it as it syncs the layer)
watch(
  () => [slots.value.map((x) => x?.layer.id ?? ''), prefs.fade] as const,
  ([ids]) => {
    voyageFades.clear()
    for (const id of ids) if (id) voyageFades.set(id, Math.max(0.05, prefs.fade))
  },
  { immediate: true },
)

// ── the field ──
const field = new Field()
const cooldown = [0, 0, 0]
const flashes: [number, number, number, number][] = [0, 1, 2].map(() => [0, 0, 99, 0])
const lastCatch = ref('')
const caughtAt = ref(0)
/** the sounds a rock may carry: what the samples list shows (its tags and favourites) -- samples and wavetables with audio */
const pool = computed(() => board.visible.filter((s) => s.audioId && !s.audioId.startsWith('synth:') && !s.zones?.length && hasAudio(s.audioId)))
const growing = (i: number) => !!slots.value[i]?.garden?.on
const podReady = (i: number) => {
  const run = garden.runFor(i)
  return !!run?.next && !run.next.again
}
let spawnIn = 1.5
function spawn(ports: Port[]) {
  const counts = [0, 1, 2].map((i) => field.rocks.filter((r) => r.vco === i).length)
  const want = [0, 1, 2].filter((i) => {
    if (!layerOf(i) || !prefs.beams[i]) return false
    if (growing(i)) return podReady(i) && !field.rocks.some((r) => r.vco === i && r.payload.kind === 'pod')
    return pool.value.length > 0 && counts[i] < 2
  })
  if (!want.length) return
  // the VCO with the fewest on their way, at random among equals
  want.sort((a, b) => counts[a] - counts[b] || Math.random() - 0.5)
  const vco = want[0]
  const port = ports[vco]
  const A = size.w / Math.max(1, size.h)
  const seed = Math.random()
  const payload = payloadFor(vco)
  if (!payload) return
  // a line that passes near the port -- or not quite: about half come close enough
  const y = Math.min(0.94, Math.max(0.06, port.y + (Math.random() - 0.5) * 0.5))
  field.add({
    vco,
    x: A + 0.15,
    y,
    vx: -(0.08 + Math.random() * 0.07),
    vy: (port.y - y) * (Math.random() * 0.03),
    r: payload.kind === 'pod' ? 0.05 : 0.036 + Math.random() * 0.026,
    spin: (Math.random() - 0.5) * 1.2,
    seed,
    payload,
  })
}

/**
 * What a new rock for VCO `vco` carries: the garden's next clip (a POD) while it grows and one's waiting, else a sound
 * from the samples list other than the one playing (null: nothing for it now).
 */
function payloadFor(vco: number): Rock['payload'] | null {
  if (!layerOf(vco) || !prefs.beams[vco]) return null
  if (growing(vco)) {
    if (!podReady(vco)) return null
    const prompt = garden.runFor(vco)?.next?.prompt ?? ''
    return { kind: 'pod', label: prompt.split(',')[0].trim().slice(0, 22).toUpperCase() || 'POD' }
  }
  const here = slots.value[vco]?.layer.soundId
  const choices = pool.value.filter((s) => s.id !== here)
  const s = choices[Math.floor(Math.random() * choices.length)]
  return s ? { kind: 'sound', soundId: s.id, label: s.settings.name.slice(0, 22).toUpperCase() } : null
}
/** a VCO's port can take a catch now (on, resting no longer) */
const portOpen = (vco: number) => !!layerOf(vco) && prefs.beams[vco] && t >= cooldown[vco]

/** A rock in: its sound into its VCO, crossfaded; a pod, the garden's next clip now. */
function caught(r: Pick<Rock, 'vco' | 'x' | 'y' | 'payload'>, t: number) {
  const i = r.vco
  const slot = slots.value[i]
  flashes[i] = [r.x, r.y, 0, 1]
  cooldown[i] = t + prefs.gap
  caughtAt.value = t
  if (!slot) return
  if (r.payload.kind === 'pod') {
    garden.stitchNow(i)
    lastCatch.value = `VCO ${i + 1} · ${SECTION_NAMES[i]} caught a pod: ${r.payload.label}`
    return
  }
  const src = board.byId(r.payload.soundId)
  if (!src) return
  const fade = Math.max(0.05, prefs.fade)
  voyageFades.set(slot.layer.id, fade)
  slot.layer.soundId = src.id
  // a sample plays through; a wavetable cycle by cycle, at its own size (it doesn't stitch: its next notes play it)
  const wt = src.settings.wtSize > 0 ? src.settings.wtSize : 0
  if (slot.layer.settings.wtSize !== wt) slot.layer.settings.wtSize = wt
  if (!wt) stitch(slot.layer.id, src.audioId, fade)
  lastCatch.value = `VCO ${i + 1} · ${SECTION_NAMES[i]} caught ${src.settings.name}`
}

// ── the frame ──
const root = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
const shipWrap = ref<HTMLDivElement>()
const hull = ref<InstanceType<typeof HullLighting>>()
/** where the ship rests (screen units) and its scale: its layers are drawn there; the bob moves them as a whole */
const shipRest = computed(() => ({ x: (size.w / Math.max(1, size.h)) * 0.48, y: 0.5 }))
// The display can zoom without changing the simulation's catch radius.
const lens = computed(() => Math.tan(54 * Math.PI / 360) / Math.tan(prefs.fov * Math.PI / 360))
const baseScale = computed(() => Math.min((0.77 * size.w) / SHIP_BOX.w, (0.78 * size.h) / SHIP_BOX.h) * lens.value)
const shipScale = computed(() => baseScale.value * camera.zoom)
const labelEls: (SVGGElement | null)[] = []
const size = reactive({ w: 1200, h: 800 })
const space = shallowRef<Space | null>(null)
const glOk = ref(true)
const beaming = reactive([false, false, false])
const cool = reactive([0, 0, 0])
let raf = 0
let last = 0
let t = 0
let bobT = 0
let shipK = 1
let pose = shipPose(0, 1.5)

/** Automatic catches stay in the unzoomed flight frame. */
function screenPorts(automatic = false): Port[] {
  const points = automatic ? rig.lockPoints : rig.lamps
  const stride = automatic ? 3 : 9
  const k = (automatic ? baseScale.value : shipK) * UNIT / Math.max(1, size.h)
  const c = Math.cos(pose.tilt), s = Math.sin(pose.tilt)
  const x = pose.x - (automatic ? camera.offsetX : 0)
  const y = pose.y - (automatic ? camera.offsetY : 0)
  return rig.model.lamps.map((_, vco) => {
    const dx = (points[stride*vco] - WIDTH/2) * k
    const dy = (points[stride*vco+1] - HEIGHT/2) * k
    return { vco, x: x + c*dx - s*dy, y: y + s*dx + c*dy, open: portOpen(vco) }
  })
}

function loop(now: number) {
  raf = requestAnimationFrame(loop)
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016)
  last = now
  t += dt
  // the audio, each VCO's
  for (let i = 0; i < 3; i++) {
    const s = layerOf(i)
    const seq = s ? readSound(s.id, scope) : 0
    signals[i].update(s?.id ?? '', s && soundSounding(s.id) ? seq : 0, scope, dt, soundRate())
    drawTrace(i)
  }
  // Captured parts use mouse deltas. Flight can continue during any drag.
  const moving = !prefs.steady
  if (moving) bobT += dt
  const A = size.w / Math.max(1, size.h)
  pose = shipPose(bobT, A)
  pose.x += A * .055
  pose.y = .5 + (pose.y - .5) * .48
  pose.tilt *= .55
  if (hull.value?.lit) {
    if (moving) flight.step(dt, signals)
    rig.update(flight, camera)
    pose.y -= flight.rise
    pose.x -= flight.yaw * .047
  } else {
    // Still image while changing decade or recovering a lost GL context.
    rig.update(LEVEL)
  }
  pose.x += camera.offsetX
  pose.y += camera.offsetY
  shipK = shipScale.value
  // the bob, moved by the compositor: the ship's layers are painted where it rests and slid / turned from there
  const rest = shipRest.value
  const wrap = shipWrap.value
  if (wrap) {
    const tf = `translate(${((pose.x - rest.x) * size.h).toFixed(1)}px, ${((pose.y - rest.y) * size.h).toFixed(1)}px) rotate(${((pose.tilt * 180) / Math.PI).toFixed(2)}deg)`
    if (wrap.style.transform !== tf) wrap.style.transform = tf
  }
  focusPart(dt)
  hull.value?.frame(t, signals, rig, selection)
  // the ports, where the ship has bobbed to
  const ports = screenPorts()
  const lockPorts = screenPorts(true)
  spawnIn -= dt
  if (spawnIn <= 0) {
    spawn(lockPorts)
    spawnIn = (9 - prefs.density * 7) * (0.6 + Math.random() * 0.8)
  }
  for (const r of field.step(dt, ports, lockPorts)) caught(r, t)
  for (let i = 0; i < 3; i++) {
    const bm = field.beaming(i)
    if (beaming[i] !== bm) beaming[i] = bm
    // (in fiftieths: a reactive write every frame re-rendered the whole view sixty times a second)
    const c = cooldown[i] > t ? Math.ceil(((cooldown[i] - t) / Math.max(1, prefs.gap)) * 50) / 50 : 0
    if (cool[i] !== c) cool[i] = c
    flashes[i][2] += dt
    controls[i].flush()
  }
  if (lastCatch.value && t - caughtAt.value > 6) lastCatch.value = ''
  // the sky
  const lv: [number, number, number] = [signals[0].level, signals[1].level, signals[2].level]
  const bass = Math.max(signals[0].bass, signals[1].bass, signals[2].bass)
  const treble = Math.max(signals[0].treble, signals[1].treble, signals[2].treble)
  const backdrop = camera.backdrop
  const sp = space.value
  if (sp && !sp.lost) {
    const E = era.value
    sp.frame({
      time: t,
      decade: (Number(E.id) - 1950) / 10,
      backdrop,
      lens: lens.value,
      px: (canvas.value?.width ?? size.w) / Math.max(1, size.w),
      ship: [pose.x, pose.y],
      ports: ports.map((p) => [p.x, p.y, beaming[p.vco] ? 1 : 0, p.open ? 1 : 0]),
      flashes,
      levels: lv,
      bass,
      treble,
      rocks: field.rocks.map((r) => ({
        a: [r.x, r.y, r.r, r.angle],
        b: [r.vco, r.beam, r.seed, (r.payload.kind === 'pod' ? 1 : 0) + (ports[r.vco].open ? 2 : 0)],
      })),
      lights: E.lightColors,
      planet: E.planetColor,
      warp: t - warpAt,
      amount: prefs.amount,
      trails: prefs.trails,
    })
  } else if (sp?.lost) glOk.value = false
  if (air.value && !air.value.lost) {
    const at = era.value.atmosphere
    const k = (airEl.value?.width ?? size.w) / Math.max(1, size.w)
    air.value.frame({
      time: t,
      sun: [k * (size.w * .5 + (size.w * .31 - size.h * backdrop[0]) * lens.value),
            k * size.h * (.5 - (.32 + backdrop[1]) * lens.value)],
      sunC: [1, 0.9, 0.72],
      dust: at.dust * prefs.amount * 0.7,
      shafts: at.shafts * prefs.amount * 0.42,
      grain: at.grain * prefs.amount * 0.17,
      emf: at.emf * prefs.amount,
      level: Math.max(...lv),
      fog: {
        amount: prefs.amount,
        lens: lens.value,
        model: era.value,
        deck: rig.deck,
        pose: [pose.x, pose.y, shipK * UNIT / Math.max(1, size.h), pose.tilt],
        power: signals.map((v) => .42 * v.level + .36 * v.bass + .65 * v.attack),
      },
    })
  }
  // the rocks' names
  for (let i = 0; i < MAX_ROCKS; i++) {
    const el = labelEls[i]
    if (!el) continue
    const r = field.rocks[i]
    if (!r) {
      el.style.opacity = '0'
      continue
    }
    el.setAttribute('transform', `translate(${(r.x * size.h).toFixed(1)} ${((r.y + r.r * 1.75) * size.h).toFixed(1)})`)
    const text = el.querySelector('text')!
    if (text.textContent !== r.payload.label) {
      text.textContent = r.payload.label
      const rect = el.querySelector('rect')!
      const w = r.payload.label.length * 7.4 + 16
      rect.setAttribute('x', String(-w / 2))
      rect.setAttribute('width', String(w))
    }
    el.querySelector('rect')!.setAttribute('stroke', HIGHLIGHT)
    el.style.opacity = r.beam >= 0 ? String(Math.max(0, 1 - r.beam * 1.4)) : ports[r.vco].open ? '0.95' : '0.45'
  }
}

// ── The actual frontmost triangle under the pointer owns the gesture. ──
const stage = ref<SVGSVGElement>()
const canOrbit = computed(() => !!hull.value?.lit)
const hovered = shallowRef<Part | null>(null)
const holding = ref(false)
const turning = ref(false)
const selection = new Float32Array(4)
let cursor: Point | null = null
let gesture: {
  id: number
  mode: 'play' | 'orbit' | 'zoom' | 'sky'
  origin: Point
  last: Point
  moved: boolean
  part: Part | null
  rock: Rock | null
  point: Point | null
} | null = null

function local(e: MouseEvent): Point {
  const box = root.value!.getBoundingClientRect()
  return { x: (e.clientX - box.left) * size.w / box.width, y: (e.clientY - box.top) * size.h / box.height }
}

function partAt(pos: Point) {
  if (shipK <= 0) return null
  const p = filmPoint(pos, pose, size.h, shipK * UNIT)
  if (p.x < -50 || p.x > WIDTH + 50 || p.y < -50 || p.y > HEIGHT + 50) return null
  const index = hull.value?.pick(rig, p.x, p.y) ?? 0
  return era.value.parts[index-1] ?? null
}

function focusPart(dt: number) {
  // Re-pick even with a stationary mouse as the ship flies past it.
  const part = gesture ? gesture.part : cursor && partAt(cursor)
  hovered.value = part
  if (part && selection[0] !== part.index) {
    selection.fill(0)
    selection[0] = part.index
  }
  const k = 1 - Math.exp(-dt * 22)
  const light = part ? (holding.value ? .32 : .19) : 0
  selection[1] += (light - selection[1]) * k
  // The freight pods have clearance inside their locking frames. Give the
  // whole assembly a little spring travel without pulling the hull apart.
  let dx = 0, dy = 0
  if (gesture?.moved && part?.travel) {
    dx = Math.tanh((gesture.last.x - gesture.origin.x)/65) * part.travel
    dy = Math.tanh((gesture.last.y - gesture.origin.y)/65) * part.travel
  }
  selection[2] += (dx - selection[2]) * k
  selection[3] += (dy - selection[3]) * k
}

function currentPoint({ kind, vco }: Part): Point {
  if (kind === 'garden') {
    garden.gardenOf(vco)
    const ring = garden.ringOf(vco)
    return ring ? ringPoint(ring) : { x: .5, y: .5 }
  }
  const lfo = garden.lfoOf(vco, kind)
  return lfo ? { x: lfo.cx, y: lfo.cy } : controls[vco].pointOf(kind)
}

function playPart({ kind, vco }: Part, p: Point) {
  if (kind === 'garden') {
    const ring = garden.ringOf(vco)
    if (ring) setRingPoint(ring, p)
  } else if (garden.lfoDrives(vco, kind)) garden.setLfoCenter(vco, kind, p)
  else controls[vco].moved(kind, p)
}

function begin(e: PointerEvent) {
  if (gesture || !e.isPrimary) return
  const pos = local(e)
  const part = e.button === 0 ? partAt(pos) : null
  const mode = gestureFor(e.button, e.shiftKey, !!part, e.pointerType === 'touch')
  if (!mode || (part && !layerOf(part.vco))) return
  e.preventDefault()
  if (mode === 'settings') {
    if (part) openSettings(part, pos.x, pos.y)
    return
  }
  const rock = !part && e.button === 0 ? field.at(pos.x/size.h, pos.y/size.h) : null
  if (mode === 'sky' && !rock) return
  stage.value!.setPointerCapture(e.pointerId)
  gesture = { id: e.pointerId, mode, origin: pos, last: pos, moved: false, part, rock, point: null }
  hovered.value = part
  holding.value = !!part
  turning.value = mode === 'orbit' || mode === 'zoom'
}

function dolly(pos: Point, delta: number) {
  const x = pos.x/size.h - pose.x, y = pos.y/size.h - pose.y
  camera.dolly(delta, Math.max(-.65, Math.min(.65, x)), Math.max(-.35, Math.min(.35, y)))
}

function wheel(e: WheelEvent) {
  if (holding.value) return
  const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size.h : 1)
  dolly(local(e), Math.max(-200, Math.min(200, pixels)))
}

function move(e: PointerEvent) {
  const g = gesture
  if (!e.isPrimary || (g && g.id !== e.pointerId)) return
  cursor = local(e)
  if (!g) return
  const dx = cursor.x - g.last.x, dy = cursor.y - g.last.y
  if (!g.moved && Math.hypot(dx, dy) < 3) return
  g.moved = true
  g.last = cursor
  if (g.mode === 'play' && g.part && layerOf(g.part.vco)) {
    g.point = dragPoint(g.point ?? currentPoint(g.part), dx, dy, size.h)
    playPart(g.part, g.point)
  } else if (g.mode === 'zoom') dolly(g.origin, dy * 2)
  else if (g.mode === 'orbit' && canOrbit.value) camera.drag(dx, dy, size.h)
}

function leave() {
  cursor = null
  if (!gesture) hovered.value = null
}

function blur() {
  finish()
  leave()
}

function finish(e?: PointerEvent) {
  const g = gesture
  if (!g || (e && g.id !== e.pointerId)) return
  const up = e?.type === 'pointerup'
  if (up) move(e)
  gesture = null
  holding.value = turning.value = false
  if (g.part && g.part.kind !== 'garden' && g.point) {
    const { kind, vco } = g.part
    if (layerOf(vco) && controls[vco].isHeld(kind)) controls[vco].ended(kind)
  }
  if (!up || e?.pointerType === 'touch') leave()
  if (stage.value?.hasPointerCapture(g.id)) stage.value.releasePointerCapture(g.id)
  const r = g.rock
  if (!up || g.moved || !r || r.beam >= 0 || !field.rocks.includes(r)) return
  if (field.lock(r, screenPorts())) return
  caughtAt.value = t
  lastCatch.value = !prefs.beams[r.vco] ? `VCO ${r.vco + 1}'s beam is off` : `VCO ${r.vco + 1}'s port is resting — ${Math.ceil(Math.max(0, cooldown[r.vco] - t))} s`
}

function resetAt(e: MouseEvent) {
  if (e.button !== 0 || e.shiftKey || gesture) return
  const pos = local(e)
  const part = partAt(pos)
  if (!part) {
    if (!field.at(pos.x/size.h, pos.y/size.h)) camera.reset()
    return
  }
  const { vco, kind } = part
  if (!layerOf(vco)) return
  if (kind === 'garden') garden.nextRing(vco)
  else {
    controls[vco].reset(kind)
    if (garden.lfoDrives(vco, kind)) garden.setLfoCenter(vco, kind, controls[vco].pointOf(kind))
  }
}

const lfoFor = ref<{ vco: number; pad: PadId; name: string; x: number; y: number } | null>(null)
function openLfo(vco: number, pad: PadId, x: number, y: number) {
  if (!layerOf(vco)) return
  if (!garden.lfoOf(vco, pad)) garden.startLfo(vco, pad)
  const name = pad.toUpperCase()
  lfoFor.value = { vco, pad, name, x: Math.max(8, Math.min(x, size.w - 248)), y: Math.max(8, Math.min(y + 12, size.h - 220)) }
  settingsFor.value = null
}

// ── a part's settings ──
const settingsFor = ref<{ part: Part; x: number; y: number } | null>(null)
function openSettings(part: Part, x: number, y: number) {
  if (!layerOf(part.vco)) return
  // (the garden's settings are the tallest)
  const tall = part.kind === 'garden' ? Math.min(560, size.h * 0.8) : 320
  lfoFor.value = null
  settingsFor.value = { part, x: Math.max(8, Math.min(x, size.w - 300)), y: Math.max(8, Math.min(y, size.h - tall - 8)) }
}
const exit = () => (board.master.playMode = 'pads')
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (lfoFor.value) lfoFor.value = null
  else if (settingsFor.value) settingsFor.value = null
  else exit()
}

let ro: ResizeObserver | undefined
function resize() {
  const el = root.value
  const c = canvas.value
  if (!el || !c) return
  size.w = el.clientWidth
  size.h = el.clientHeight
  const k = Math.min(2, window.devicePixelRatio || 1) * 0.55
  c.width = Math.max(1, Math.round(size.w * k))
  c.height = Math.max(1, Math.round(size.h * k))
  if (airEl.value) {
    airEl.value.width = Math.max(1, Math.round(size.w * 0.5))
    airEl.value.height = Math.max(1, Math.round(size.h * 0.5))
  }
}
onMounted(() => {
  resize()
  ro = new ResizeObserver(resize)
  ro.observe(root.value!)
  try {
    space.value = Space.create(canvas.value!)
    air.value = airEl.value ? Air.create(airEl.value) : null
  } catch (e) {
    console.warn('[voyage]', e)
    space.value = null
  }
  glOk.value = !!space.value
  window.addEventListener('keydown', onKey)
  window.addEventListener('blur', blur)
  raf = requestAnimationFrame(loop)
})
onBeforeUnmount(() => {
  finish()
  cancelAnimationFrame(raf)
  ro?.disconnect()
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('blur', blur)
  unwatch.forEach((u) => u())
  voyageFades.clear()
  space.value?.dispose()
  air.value?.dispose()
})

const hudVars = computed(() => ({
  '--e0': era.value.lights[0],
  '--e1': era.value.lights[1],
  '--e2': era.value.lights[2],
}))
const vcoName = (i: number) => {
  const x = slots.value[i]
  return x ? (board.byId(x.layer.soundId)?.settings.name ?? '—') : 'EMPTY'
}
const pct = (v: number) => `${Math.round(v * 100)}%`
const secs = (v: number) => `${v.toFixed(1)}s`
const airEl = ref<HTMLCanvasElement>()
const air = shallowRef<Air | null>(null)
const noiseTile = grainTile()
const caption = computed(() => {
  if (turning.value) return {
    head: `CAMERA · ${pct(camera.zoom)}`, body: 'Right-drag to orbit · Shift + right-drag to zoom · HOME to reset',
  }
  const p = hovered.value
  if (p) {
    const s = layerOf(p.vco)?.settings
    const head = `VCO ${p.vco + 1} · ${p.name.toUpperCase()} · ${p.kind.toUpperCase()}`
    if (!s) return { head, body: 'Empty VCO' }
    const lfo = p.kind !== 'garden' && garden.lfoOf(p.vco, p.kind)
    const [x, y] = lfo
      ? ['LFO centre X ' + pct(lfo.cx), 'centre Y ' + pct(lfo.cy)]
      : readout(p.kind, s, garden.ringOf(p.vco))
    return { head, body: `↔ ${x}   ↕ ${y}${holding.value ? '' : '  ·  Shift-click for settings'}` }
  }
  if (lastCatch.value) return { head: 'TRACTOR BEAM', body: lastCatch.value }
  return { head: 'FLIGHT CONTROLS', body: 'Left-drag a part to play · Right-drag to orbit · Scroll to zoom · Click a rock to beam it in' }
})
</script>

<template>
  <Teleport to="body">
    <div ref="root" class="voyage" :style="hudVars" @contextmenu.prevent>
      <canvas ref="canvas" class="sky" :class="{ off: !glOk }" />
      <div v-if="!glOk" class="sky still-sky" />
      <svg
        ref="stage" class="stage" :class="{ playable: hovered && layerOf(hovered.vco), turning: turning || holding }"
        :viewBox="`0 0 ${size.w} ${size.h}`"
        @pointerdown="begin" @pointermove="move" @pointerleave="leave"
        @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish"
        @wheel.prevent="wheel" @dblclick="resetAt"
      >
        <!-- the rocks' names (under the ship: the rocks pass behind it) -->
        <g class="labels">
          <g v-for="i in MAX_ROCKS" :key="i" :ref="(el) => (labelEls[i - 1] = el as SVGGElement)" style="opacity: 0">
            <rect x="-30" y="-11" width="60" height="20" rx="10" :fill="INK" stroke-width="2" />
            <text x="0" y="4" text-anchor="middle" />
          </g>
        </g>
      </svg>
      <div ref="shipWrap" class="ship-wrap" :style="{ transformOrigin: `${shipRest.x * size.h}px ${shipRest.y * size.h}px` }">
        <HullLighting
          ref="hull" :id="era.id" :x="shipRest.x * size.h" :y="shipRest.y * size.h"
          :scale="shipScale * UNIT" :lens="lens" :amount="prefs.amount" :beaming="beaming"
        />
      </div>

      <div class="atmosphere">
        <canvas ref="airEl" class="air" />
        <div class="film vignette" :style="{ opacity: era.atmosphere.vignette * (0.4 + 0.6 * prefs.amount) * 0.85 }" />
        <div class="film tint" :style="{ background: `rgb(${era.atmosphere.tint.map((v) => Math.round(v * 255)).join(',')})`, opacity: 0.18 * prefs.amount }" />
        <div class="film grain" :style="{ opacity: era.atmosphere.grain * prefs.amount * 0.28, backgroundImage: `url(${noiseTile})` }" />
      </div>
      <header class="hud" @pointerdown.stop>
        <div class="brand">
          <b>VOYAGE</b>
          <small>{{ board.selectedPatch?.name ?? '' }}</small>
        </div>
        <div class="crew">
          <div v-for="i in [0, 1, 2]" :key="i" class="vco" :class="{ empty: !slots[i], off: !prefs.beams[i] }" :style="{ '--c': era.lights[i], '--h': HIGHLIGHT }">
            <span class="num">{{ i + 1 }}</span>
            <span class="who">
              <em>{{ SECTION_NAMES[i] }}{{ slots[i]?.garden?.on ? ' · GROWING' : '' }}</em>
              <span class="nm">{{ vcoName(i) }}</span>
            </span>
            <svg v-if="slots[i]" class="trace" viewBox="0 0 80 18" aria-hidden="true">
              <path :ref="(el) => (traces[i] = el as SVGPathElement | null)" fill="none" stroke="var(--c)" stroke-width="1.4" />
            </svg>
            <button
              class="beam"
              :class="{ on: prefs.beams[i], pulling: beaming[i] }"
              :disabled="!slots[i]"
              :title="prefs.beams[i] ? `VCO ${i + 1}'s tractor beam is on: rocks meant for it are pulled in — click to let them pass` : `VCO ${i + 1}'s tractor beam is off — click to catch rocks again`"
              @click="prefs.beams[i] = !prefs.beams[i]"
            >
              <v-icon size="16" icon="mdi-magnet-on" />
            </button>
            <GardenBar v-if="slots[i]" class="hud-garden" :x="slots[i]!" :slot="i" compact />
            <i class="rest" :style="{ transform: `scaleX(${cool[i]})` }" />
          </div>
        </div>
        <div class="knobs">
          <Knob v-model="prefs.gap" label="GAP" :min="4" :max="60" :step="1" :default="DEFAULTS.gap" :format="(v: number) => `${Math.round(v)}s`" :size="26" title="After a catch, how long a port rests before it pulls in another" />
          <Knob v-model="prefs.density" label="FIELD" :min="0" :max="1" :default="DEFAULTS.density" :format="pct" :size="26" title="How thick the field of rocks is" />
          <Knob v-model="prefs.fade" label="XFADE" :min="0.1" :max="10" :default="DEFAULTS.fade" :format="secs" :size="26" title="How long a caught sound takes to crossfade in (a growing VCO keeps its garden's)" />
          <Knob v-model="prefs.fov" label="FOV" :min="50" :max="74" :default="DEFAULTS.fov" :format="(v: number) => `${Math.round(v)}°`" :size="26" title="Camera field of view, focused on the ship" />
          <Knob v-model="prefs.amount" label="FX" :min="0" :max="1" :default="DEFAULTS.amount" :format="pct" :size="26" title="Light, nebula and film intensity" />
          <Knob v-model="prefs.trails" label="TRAILS" :min="0" :max="1" :default="DEFAULTS.trails" :format="pct" :size="26" title="How long the light lingers" />
          <button class="tog" :class="{ on: prefs.steady }" title="Hold the current position and heading while the lights and engines respond to sound" @click="prefs.steady = !prefs.steady">STEADY</button>
          <button class="exit" title="Back to the pads (Esc)" @click="exit"><v-icon size="16" icon="mdi-view-grid-outline" /> PADS</button>
        </div>
        <!-- the way out by mouse: in a DAW, Esc goes to the host (it can close the plugin's window), not to us -->
        <button class="close" title="Close the voyage: back to the pads" aria-label="Close the voyage" @click="exit">
          <v-icon size="22" icon="mdi-close" />
        </button>
      </header>

      <nav class="eras" @pointerdown.stop>
        <button class="step" title="The decade before" @click="stepEra(-1)"><v-icon size="16" icon="mdi-chevron-left" /></button>
        <button
          v-for="e in ERAS"
          :key="e.id"
          class="era"
          :class="{ on: e.id === era.id }"
          :title="`${e.label} — ${e.title}: ${e.blurb}`"
          @click="prefs.era = e.id"
        >
          {{ e.label }}
        </button>
        <button class="step" title="The decade after" @click="stepEra(1)"><v-icon size="16" icon="mdi-chevron-right" /></button>
        <span class="era-title">{{ era.title }}</span>
        <button class="tog" title="Restore the original camera angle and zoom" @click="camera.reset()">HOME</button>
      </nav>

      <footer class="caption" :style="{ '--accent': hovered ? era.lights[hovered.vco] : undefined }" @pointerdown.stop>
        <b>{{ caption.head }}</b>
        <span>{{ caption.body }}</span>
      </footer>

      <div v-if="!glOk" class="nogl">Still sky · ship controls available</div>

      <div
        v-if="settingsFor && layerOf(settingsFor.part.vco)"
        class="pop"
        :class="{ tall: settingsFor.part.kind === 'garden' }"
        :style="{ left: `${settingsFor.x}px`, top: `${settingsFor.y}px`, '--line': HIGHLIGHT, '--lcd-bg': DEEP }"
        @pointerdown.stop
        @click.stop
      >
        <div class="pop-head">
          <b>{{ settingsFor.part.name }}</b>
          <small>VCO {{ settingsFor.part.vco + 1 }} · {{ settingsFor.part.kind.toUpperCase() }}</small>
        </div>
        <GardenSettings v-if="settingsFor.part.kind === 'garden'" :slot="settingsFor.part.vco" />
        <template v-else>
          <div class="row">
            <button
              class="grows"
              :class="{ on: garden.growsPad(settingsFor.part.vco, settingsFor.part.kind) }"
              title="GROW: each new clip from the garden walks this part somewhere new (with an LFO on, its centre)"
              @click="garden.toggleGrowPad(settingsFor.part.vco, settingsFor.part.kind as PadId)"
            >
              <v-icon size="13" icon="mdi-sprout" /> GROW
            </button>
            <button
              class="grows"
              :class="{ on: garden.lfoDrives(settingsFor.part.vco, settingsFor.part.kind) }"
              title="LFO: a shape traced round this part's point (its panel)"
              @click="openLfo(settingsFor.part.vco, settingsFor.part.kind as PadId, settingsFor.x, settingsFor.y)"
            >
              <v-icon size="13" icon="mdi-chart-timeline-variant" /> LFO
            </button>
          </div>
          <PadSettings :kind="settingsFor.part.kind" :sound="layerOf(settingsFor.part.vco)!" :slot="settingsFor.part.vco" :pads="controls[settingsFor.part.vco]" />
        </template>
        <button class="done" @click="settingsFor = null">DONE</button>
      </div>
      <div
        v-if="lfoFor && layerOf(lfoFor.vco)"
        class="pop lfo-pop"
        :style="{ left: `${lfoFor.x}px`, top: `${lfoFor.y}px`, '--line': HIGHLIGHT, '--lcd-bg': DEEP }"
        @pointerdown.stop
        @click.stop
        @contextmenu.prevent.stop
      >
        <div class="pop-head">
          <b>{{ lfoFor.name }}</b>
          <small>VCO {{ lfoFor.vco + 1 }} · {{ lfoFor.pad.toUpperCase() }} · drag the part: the shape's centre</small>
        </div>
        <div class="lfo-face"><PadLfoPanel :slot="lfoFor.vco" :pad="lfoFor.pad" @close="lfoFor = null" /></div>
      </div>
      <span class="sr" aria-live="polite">{{ caption.head }}: {{ caption.body }}</span>
    </div>
  </Teleport>
</template>

<style scoped>
.voyage {
  --hud-bg: #081014;
  --hud-fg: #e0e9e9;
  --hud-r: 4px;
  position: fixed;
  /* (above the on-screen keyboard, when it's out: App.vue sets its height) */
  inset: 0 0 var(--piano-h, 0px) 0;
  z-index: 2400;
  overflow: hidden;
  background: #000;
  color: var(--hud-fg);
  user-select: none;
}
.sky {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.sky.off {
  visibility: hidden;
}
.still-sky {
  background: #03060a url('../assets/voyage/cloud.webp') center / cover;
}
.stage {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  touch-action: none;
}
.stage.playable {
  cursor: grab;
}
.stage.turning {
  cursor: grabbing;
}
.ship-wrap {
  position: absolute;
  inset: 0;
  pointer-events: none;
  will-change: transform;
}
.labels {
  pointer-events: none;
}
.labels text {
  font-family: 'Orbitron', sans-serif;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 1px;
  fill: var(--hud-fg);
}
.hud {
  position: absolute;
  top: 10px;
  left: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: center;
  flex-wrap: wrap;
  pointer-events: none;
}
.hud > * {
  pointer-events: auto;
}
.brand,
.vco,
.knobs,
.eras,
.caption {
  border-radius: var(--hud-r);
  background: linear-gradient(180deg, #172228ea, #070d11ed);
  border: 1px solid #8399a552;
  box-shadow: inset 0 1px #ffffff0d, 0 4px 12px #02040866;
}
.brand {
  display: flex;
  flex-direction: column;
  line-height: 1;
  padding: 6px 14px 7px;
}
.brand b {
  font-family: 'Orbitron', sans-serif;
  font-size: 18px;
  letter-spacing: 4px;
  color: #e4eeeb;
}
.brand small {
  margin-top: 3px;
  font-family: 'VT323', monospace;
  font-size: 14px;
  color: var(--hud-fg);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.crew {
  display: flex;
  gap: 8px;
  flex: 1;
  justify-content: center;
  min-width: 0;
}
.vco {
  position: relative;
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 1;
  min-width: 0;
  max-width: 292px;
  padding: 4px 6px 6px 4px;
  border-top: 2px solid var(--c);
  overflow: hidden;
}
.vco.empty {
  opacity: 0.45;
}
.num {
  display: grid;
  place-items: center;
  width: 18px;
  height: 28px;
  flex: none;
  color: var(--c);
  font: 18px 'Courier New', monospace;
}
.who {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  line-height: 1.1;
}
.who em {
  font: 700 10px 'Courier New', monospace;
  letter-spacing: .7px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--c);
}
.nm {
  font-family: 'VT323', monospace;
  font-size: 16px;
  color: var(--hud-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.beam {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 3px;
  color: var(--h);
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--c) 60%, transparent);
  opacity: 0.6;
}
.beam.on {
  opacity: 1;
  background: color-mix(in srgb, var(--c) 16%, transparent);
  color: var(--c);
}
.beam.pulling {
  animation: pull 0.35s ease-in-out infinite alternate;
}
@keyframes pull {
  to {
    background: var(--c);
    box-shadow: 0 0 14px var(--c);
  }
}
.rest {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: var(--c);
  transform-origin: left;
}
.knobs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  --line: var(--hud-fg);
}
.knobs :deep(.label) {
  color: var(--hud-fg);
}
.tog,
.exit {
  font: 700 11px 'Courier New', monospace;
  letter-spacing: 1px;
  padding: 6px 8px;
  border-radius: 3px;
  color: var(--hud-fg);
  border: 1px solid var(--e2);
  background: transparent;
}
.tog.on {
  color: var(--hud-bg);
  background: var(--e2);
}
.exit {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--hud-bg);
  background: var(--e0);
  border-color: var(--e0);
}
.close {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 3px;
  color: var(--hud-bg);
  background: var(--e0);
  border: 1px solid var(--hud-bg);
  box-shadow: 0 4px 16px color-mix(in srgb, var(--e2) 30%, transparent);
  cursor: pointer;
}
.close:hover {
  background: var(--e1);
  transform: scale(1.08);
}
.caption {
  position: absolute;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  display: flex;
  align-items: baseline;
  gap: 12px;
  width: max-content;
  max-width: calc(100% - 32px);
  padding: 7px 18px;
  border: 0;
  background: #05090dcc;
  color: #afc2ce;
  white-space: nowrap;
  overflow: hidden;
}
.eras {
  position: absolute;
  left: 50%;
  bottom: 64px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 6px 8px;
}
.era,
.step {
  display: grid;
  place-items: center;
  min-width: 34px;
  height: 24px;
  padding: 0 6px;
  border-radius: calc(var(--hud-r) * 0.6);
  font: 700 12px 'Courier New', monospace;
  color: var(--hud-fg);
  background: transparent;
  opacity: 0.7;
}
.era:hover,
.step:hover {
  opacity: 1;
}
.era.on {
  opacity: 1;
  color: var(--hud-bg);
  background: var(--e0);
}
.era-title {
  margin: 0 6px 0 4px;
  font: 700 12px 'Courier New', monospace;
  letter-spacing: 2px;
  color: var(--e0);
  white-space: nowrap;
}
.caption b {
  font: 700 12px 'Courier New', monospace;
  letter-spacing: 1.4px;
  color: var(--accent, var(--e0));
}
.caption span {
  font: 12px 'Courier New', monospace;
  color: var(--hud-fg);
  overflow: hidden;
  text-overflow: ellipsis;
}
.nogl {
  position: absolute;
  top: 70px;
  left: 50%;
  transform: translateX(-50%);
  font-family: 'VT323', monospace;
  font-size: 16px;
  opacity: 0.7;
}
.pop {
  position: absolute;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 290px;
  max-height: 320px;
  overflow: auto;
  padding: 10px;
  border-radius: 18px;
  background: color-mix(in srgb, var(--lcd-bg) 94%, transparent);
  border: 3px solid var(--line);
  box-shadow: 5px 5px 0 var(--hud-bg);
}
.pop.tall {
  width: 320px;
  max-height: min(560px, 80vh);
}
.grows {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 10px;
  border-radius: 10px;
  font-family: 'VT323', monospace;
  font-size: 15px;
  color: color-mix(in srgb, var(--line) 75%, transparent);
  background: color-mix(in srgb, var(--line) 10%, var(--lcd-bg));
  border: 1px solid color-mix(in srgb, var(--line) 45%, transparent);
}
.grows.on {
  color: #05030a;
  background: #7dff6a;
  border-color: #7dff6a;
  box-shadow: 0 0 8px rgba(125, 255, 106, 0.5);
}
.hud-garden {
  flex: none;
}
.pop-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.1;
}
.pop-head b {
  font-family: 'Orbitron', sans-serif;
  font-size: 12px;
  letter-spacing: 2px;
  color: var(--line);
}
.pop-head small {
  font-family: 'VT323', monospace;
  font-size: 14px;
  color: color-mix(in srgb, var(--line) 70%, transparent);
}
.pop .done {
  padding: 2px 14px;
  border-radius: 10px;
  font-family: 'VT323', monospace;
  font-size: 16px;
  color: var(--line);
  border: 1px solid var(--line);
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}
@media (max-width: 860px) {
  .caption {
    bottom: 6px;
    flex-direction: column;
    align-items: center;
    padding: 5px 10px;
    gap: 3px;
  }
  .caption b, .caption span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11px;
  }
}
.lfo-pop {
  width: 240px;
  max-height: none;
}
.lfo-face {
  position: relative;
  align-self: stretch;
  flex-shrink: 0;
  height: 170px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 40%, transparent);
}
.pop .row {
  display: flex;
  gap: 6px;
}
.atmosphere,
.air,
.film {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.air {
  mix-blend-mode: screen;
}
.film.vignette {
  background: radial-gradient(ellipse at 50% 45%, transparent 50%, rgba(0, 0, 0, 0.5) 85%, rgba(0, 0, 0, 0.85) 115%);
}
.film.tint {
  mix-blend-mode: soft-light;
}
.film.grain {
  background-size: 256px 256px;
  mix-blend-mode: overlay;
}
.trace {
  flex: none;
  width: 54px;
  height: 22px;
  filter: drop-shadow(0 0 3px var(--c));
}
@media (max-width: 1530px) {
  .brand { display: none; }
}
@media (max-width: 1330px) {
  .trace { display: none; }
}
@media (max-width: 1180px) {
  .crew { flex-basis: 100%; }
  .hud { gap: 4px; }
}
@media (max-width: 840px) {
  .era-title { display: none; }
  .era, .step { min-width: 25px; padding: 0 3px; }
  .eras { gap: 1px; }
  .vco { padding: 3px; }
}
@media (max-width: 640px) {
  .crew, .knobs { flex-wrap: wrap; justify-content: center; }
  .vco { flex-basis: 185px; }
  .knobs { max-width: calc(100% - 44px); }
  .eras { max-width: calc(100% - 12px); flex-wrap: wrap; justify-content: center; }
}
</style>
