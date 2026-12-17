<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FLEET, HEIGHT, WIDTH, meshOf, plateOf, surfaceOf } from '../../lib/voyage/fleet'
import type { Rock, Port } from '../../lib/voyage/field'
import type { SceneCamera } from '../../lib/voyage/course'
import { createHull } from '../../lib/voyage/hullGL'
import { HullPicker } from '../../lib/voyage/picking'
import { EXPOSURES, type Rig } from '../../lib/voyage/rig'
import type { VoyageSignal } from '../../lib/voyage/signal'

const props = defineProps<{ id: string; width: number; height: number; scale: number; lens: number; amount: number; beaming: boolean[] }>()
const canvas = ref<HTMLCanvasElement>()
const lit = ref(false)
let hull: ReturnType<typeof createHull> = null
let picker: HullPicker | null = null
let loading: AbortController | undefined
const box = (x: number, y: number, w: number, h: number) => ({
  left: `${props.width * .535 + (x - WIDTH / 2) * props.scale}px`,
  top: `${props.height * .5 + (y - HEIGHT / 2) * props.scale}px`,
  width: `${w * props.scale}px`,
  height: `${h * props.scale}px`,
})
const pixels = computed(() => Math.min(4096 / Math.max(props.width, props.height), window.devicePixelRatio || 1))

async function mesh(id: string, signal: AbortSignal) {
  const response = await fetch(meshOf(id), { signal })
  if (!response.ok || !response.body) throw new Error(`Missing Voyage mesh ${id}`)
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

async function image(url: string) {
  const img = new Image()
  img.src = url
  await img.decode()
  return img
}

async function upload() {
  loading?.abort()
  lit.value = false
  picker = null
  const { id } = props
  loading = new AbortController()
  const { signal } = loading
  try {
    const urls = EXPOSURES.flatMap(suffix => [plateOf(id + suffix), surfaceOf(id + suffix)])
    const data = await mesh(id, signal)
    if (signal.aborted || props.id !== id) return
    picker = new HullPicker(data)
    if (!hull) return
    const images = await Promise.all(urls.map(image))
    if (signal.aborted || props.id !== id) return
    hull.load(FLEET[id], data, images)
    lit.value = true
  } catch (e) {
    if (!signal.aborted) console.warn('[voyage] Using still hull', e)
  }
}
function start() {
  try {
    hull = createHull(canvas.value!)
  } catch (e) {
    console.warn('[voyage] Using still hull', e)
  }
  upload()
}
function lost(event: Event) {
  event.preventDefault()
  loading?.abort()
  lit.value = false
  hull = null
}
watch(() => props.id, upload)
onMounted(start)
onBeforeUnmount(() => {
  loading?.abort()
  hull?.dispose()
})
defineExpose({
  lit,
  pick(rig: Rig, x: number, y: number, inFrontOf?: number) {
    return picker?.pick(rig, x, y, inFrontOf) ?? 0
  },
  frame(time: number, signals: VoyageSignal[], rig: Rig, selection: Float32Array, scene: SceneCamera, rocks: Rock[], ports: Port[]) {
    if (lit.value) hull?.draw(time, signals, props.beaming, props.amount, props.lens, rig, selection, scene, rocks, ports)
  },
})
</script>

<template>
  <img v-if="!lit" :src="plateOf(id)" alt="" :style="box(0, 0, WIDTH, HEIGHT)" />
  <canvas
    ref="canvas"
    :class="{ hidden: !lit }"
    style="inset: 0; width: 100%; height: 100%"
    :width="Math.max(1, Math.round(width * pixels))"
    :height="Math.max(1, Math.round(height * pixels))"
    @webglcontextlost="lost"
    @webglcontextrestored="start"
  />
</template>

<style scoped>
img, canvas {
  position: absolute;
  pointer-events: none;
}
.hidden {
  visibility: hidden;
}
</style>
