<script setup lang="ts">
import type { CockpitDesign, Skin } from '../../../lib/voyage/cockpit/design'
import wheelhouse from '../../../assets/voyage/wheelhouse.webp'
import consolePlate from '../../../assets/voyage/console.webp'

defineProps<{ design: CockpitDesign; skin: Skin }>()
const decks = ['BOW', 'MIDSHIPS', 'STERN']
</script>

<template>
  <g class="freight">
    <defs>
      <!-- Use exactly the same window for compositing and the sky's hit test. -->
      <clipPath id="kt-shell">
        <path :d="`M-2000 -1200H3600V2100H-2000Z ${design.glass}`" clip-rule="evenodd" />
      </clipPath>
      <linearGradient id="kt-sill" x2="0" y2="1">
        <stop stop-color="#5a6261" />
        <stop offset=".16" stop-color="#121c24" />
        <stop offset=".81" stop-color="#090d0f" />
        <stop offset="1" stop-color="#000" />
      </linearGradient>
      <linearGradient id="kt-well" x2=".12" y2="1">
        <stop stop-color="#010405" stop-opacity=".92" />
        <stop offset=".18" stop-color="#070d13" stop-opacity=".45" />
        <stop offset="1" stop-color="#070e14" stop-opacity=".72" />
      </linearGradient>
      <pattern id="kt-vent" width="10" height="13" patternUnits="userSpaceOnUse">
        <rect width="10" height="13" fill="#0d1216" />
        <path d="M0 2H10" stroke="#323c40" stroke-width="2" />
        <path d="M0 8H10" stroke="#020406" stroke-width="6" />
      </pattern>
    </defs>
    <g clip-path="url(#kt-shell)">
      <rect x="-2000" y="-1200" width="5600" height="3300" fill="#070c10" />
      <rect x="-900" y="-800" width="3400" height="2400" fill="url(#kt-vent)" opacity=".55" />
      <image :href="wheelhouse" width="1600" height="441" preserveAspectRatio="none" />
      <rect x="-900" y="413" width="3400" height="33" fill="url(#kt-sill)" />
      <rect x="-900" y="413" width="3400" height="32" fill="url(#tx-scratches)" opacity=".15" style="mix-blend-mode: screen" />
      <rect x="-6" y="441" width="1612" height="474" fill="#040609" />
      <g v-for="(deck, i) of decks" :key="i" :transform="`translate(${design.screens[i].x - 34} 0)`">
        <rect x="152" y="416" width="226" height="23" rx="2" fill="#080a09" stroke="#3f4749" />
        <text x="265" y="432" text-anchor="middle" :fill="skin.vco[i]" letter-spacing="3">0{{ i + 1 }} / {{ deck }}</text>
        <image :href="consolePlate" x="3" y="441" width="524" height="471" preserveAspectRatio="none" />
        <g transform="translate(14 0)">
          <g fill="url(#kt-well)" stroke="#728083" stroke-opacity=".5">
            <rect x="6" y="448" width="218" height="118" rx="12" />
            <rect x="228" y="458" width="226" height="92" rx="7" />
            <rect x="5" y="604" width="217" height="152" rx="5" />
            <rect x="228" y="595" width="198" height="161" rx="6" />
            <rect x="447" y="547" width="60" height="209" rx="5" />
            <rect x="3" y="762" width="355" height="141" rx="6" />
            <circle cx="412" cy="812" r="49" />
          </g>
          <rect x="236" y="557" width="182" height="24" rx="3" fill="#080e10" stroke="#6e7776" />
          <g fill="#d7d6c7">
            <text x="198" y="586">POS</text>
            <text x="300" y="459" text-anchor="middle" font-size="9" letter-spacing="2">SEQUENCER</text>
            <text x="327" y="591" text-anchor="middle" font-size="8" letter-spacing="3">SPECTRUM</text>
          </g>
          <g stroke="#9a9e95" stroke-width="1.3">
            <path v-for="k in 9" :key="k" :d="`M448 ${556 + k*18}h8 m42 0h8`" />
          </g>
          <circle cx="478" cy="850" r="29" stroke="#666f73" stroke-width="3" fill="#010506" />
          <rect x="0" y="926" width="509" height="16" rx="3" fill="url(#kt-sill)" />
        </g>
      </g>
    </g>
    <path :d="design.glass" stroke="#060a0c" stroke-width="3" fill="none" />
  </g>
</template>

<style scoped>
.freight {
  font: bold 12px 'Courier New', monospace;
}
</style>
