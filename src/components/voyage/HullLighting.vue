<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { HEIGHT, WIDTH, plateOf } from '../../lib/voyage/fleet'
import { createHull, FRAME } from '../../lib/voyage/hullGL'
import type { VoyageSignal } from '../../lib/voyage/signal'

const props = defineProps<{ id: string; x: number; y: number; scale: number; amount: number; beaming: boolean[] }>()
const canvas = ref<HTMLCanvasElement>()
const image = ref<HTMLImageElement>()
const lit = ref(false)
let hull: ReturnType<typeof createHull> = null
const box = (x: number, y: number, w: number, h: number) => ({
  left: `${props.x + (x - WIDTH / 2) * props.scale}px`,
  top: `${props.y + (y - HEIGHT / 2) * props.scale}px`,
  width: `${w * props.scale}px`,
  height: `${h * props.scale}px`,
})
const pixels = computed(() => Math.min(1881 / WIDTH, props.scale * (window.devicePixelRatio || 1)))
watch(() => props.id, () => { lit.value = false })

function upload() {
  const img = image.value
  if (!img?.naturalWidth || !hull) return
  try {
    hull.load(props.id, img)
    lit.value = true
  } catch (e) {
    console.warn('[voyage] Using unlit hull', e)
    lit.value = false
  }
}
function start() {
  try {
    hull = createHull(canvas.value!)
    upload()
  } catch (e) {
    console.warn('[voyage] Using unlit hull', e)
  }
}
function lost(event: Event) {
  event.preventDefault()
  lit.value = false
  hull = null
}
onMounted(start)
onBeforeUnmount(() => hull?.dispose())
defineExpose({
  frame(time: number, signals: VoyageSignal[]) {
    if (lit.value) hull?.draw(time, signals, props.beaming, props.amount)
  },
})
</script>

<template>
  <img :key="id" ref="image" :src="plateOf(id)" alt="" :style="box(0, 0, WIDTH, HEIGHT)" :class="{ hidden: lit }" @load="upload" />
  <canvas
    ref="canvas"
    :class="{ hidden: !lit }"
    :style="box(FRAME.x, FRAME.y, FRAME.w, FRAME.h)"
    :width="Math.max(1, Math.round(FRAME.w * pixels))"
    :height="Math.max(1, Math.round(FRAME.h * pixels))"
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
