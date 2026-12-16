<script setup lang="ts">
import type { CockpitDesign, Skin } from '../../../lib/voyage/cockpit/design'

defineProps<{ design: CockpitDesign; skin: Skin }>()
</script>

<template>
  <!-- Out-of-focus console reflections in the pressure glass. -->
  <g clip-path="url(#cp-glass)" opacity=".12" style="mix-blend-mode: screen">
    <g v-for="(_, i) in design.gauges" :key="i" :transform="`translate(${376 + 360*i} 334) skewX(${(i-1)*15})`">
      <rect width="120" height="55" rx="8" fill="#46766a" />
      <path d="M 0 31 H 112 M 20 43 H 103" stroke="#7de3bc" stroke-width="3" stroke-dasharray="9 3" />
      <path d="M 140 38 H 205 M 140 52 H 188" :stroke="skin.vco[i]" stroke-width="7" stroke-dasharray="13 6" />
    </g>
  </g>
</template>
