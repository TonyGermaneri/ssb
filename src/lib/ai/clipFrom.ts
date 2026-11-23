/**
 * GROW FROM's clip, as both of Stable Audio 3's homes take it (soundHost SoundFrom): the browser's worker
 * (workers/sa3.worker.ts) and audio.cpp in the app and plugin (soundHost requestFor). What a continuation listens to,
 * and the clip as a WAV for audio.cpp. Pure, so it's tested.
 */

/** samples a latent frame covers (Stable Audio 3's SAME codec, 44.1 kHz) */
export const FRAME = 4096
/** most of a clip a continuation listens to before it (seconds): enough for its rhythm and key, no more work */
export const CONTEXT_S = 8
const RATE = 44100

function loudness(x: Float32Array, a: number, b: number) {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, b - a))
}

/** the samples a clip sounds for: its quiet tail left off (a fade to silence leaves nothing to continue from) */
export function soundingLength(l: Float32Array, r: Float32Array): number {
  const win = 2048
  let whole = 0
  for (let i = 0; i < l.length; i++) whole += l[i] * l[i] + r[i] * r[i]
  const floor = Math.sqrt(whole / Math.max(1, 2 * l.length)) * 0.1
  let end = l.length
  while (end > win * 4 && Math.max(loudness(l, end - win, end), loudness(r, end - win, end)) < floor) end -= win
  return end
}

/**
 * What a continuation follows: the clip's last CONTEXT_S seconds before its quiet tail, a whole number of frames long
 * (no codec padding inside what's kept), ending where it stops sounding.
 */
export function continueContext(l: Float32Array, r: Float32Array): { left: Float32Array; right: Float32Array; frames: number } {
  const end = soundingLength(l, r)
  const frames = Math.max(1, Math.floor(Math.min(CONTEXT_S * RATE, end) / FRAME))
  const a = Math.max(0, end - frames * FRAME)
  return { left: l.subarray(a, end), right: r.subarray(a, end), frames }
}

/** stereo float samples as a 16-bit PCM WAV, base64 (audio.cpp's audio_base64) */
export function wavBase64(l: Float32Array, r: Float32Array, rate = RATE): string {
  const n = l.length
  const bytes = new Uint8Array(44 + n * 4)
  const v = new DataView(bytes.buffer)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 4, true)
  str(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 2, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 4, true)
  v.setUint16(32, 4, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 4, true)
  const q = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)))
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, q(l[i]), true)
    v.setInt16(46 + i * 4, q(r[i]), true)
  }
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
