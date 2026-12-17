import { reactive } from 'vue'

/**
 * VOYAGE's crossfades, by layer id: while the ship sails, a VCO's new sound (a caught rock's) stitches into what's
 * sounding over this many seconds, as a growing garden's clips do -- the page's engine by engine.stitch, the plugin's
 * as the layer arrives with its new audio (engineSync reads this beside the garden's fade).
 */
export const voyageFades = reactive(new Map<string, number>())

/**
 * A garden VCO stepping through its takes (◀ ▶, stores/garden.ts goBack), by layer id: its next stitch is instant --
 * no crossfade -- in the plugin's engine too (engineSync reads this before the garden's fade). Cleared a moment later.
 */
export const instantStitches = reactive(new Map<string, number>())
/** the shortest stitch the engines take (voice.ts and Engine.cpp's clamp): heard as a cut, without a click */
export const INSTANT_FADE = 0.005
