import { fft } from '../semantic/timbre'

const N = 512
const hann = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)))
// Every FFT bin contributes, including the harmonics between log display columns.
const columns = Uint8Array.from({ length: N / 2 + 1 }, (_, k) => Math.floor(Math.log2(1 + k / 4) * 32 / Math.log2(1 + N / 8)))

/**
 * One VCO's lights. The plugin supplies scope blocks at ~30 Hz, independently
 * of the display. Hold a block until the next one or the engine declares it
 * stale. Otherwise a sustained note would strobe on a high refresh display.
 */
export class VoyageSignal {
  readonly wave = new Uint8Array(128).fill(128)
  readonly spectrum = new Float32Array(32)
  private readonly re = new Float32Array(N)
  private readonly im = new Float32Array(N)
  level = 0
  bass = 0
  middle = 0
  treble = 0
  attack = 0
  private source = ''
  private sequence = 0
  private previous = 0
  private readonly target = new Float32Array(4)

  update(id: string, sequence: number, samples: Float32Array, dt: number, rate: number) {
    if (id !== this.source) {
      this.source = id
      this.sequence = 0
      this.level = this.bass = this.middle = this.treble = this.previous = this.attack = 0
      this.spectrum.fill(0)
      this.wave.fill(128)
    }
    const { re, im, wave, spectrum, target } = this
    this.attack *= Math.exp(-dt / 0.14)
    if (sequence <= 0) {
      target.fill(0)
      this.previous = 0
      if (this.sequence) {
        wave.fill(128)
        spectrum.fill(0)
      }
      this.sequence = 0
    } else if (sequence !== this.sequence) {
      this.sequence = sequence
      let power = 0
      for (let i = 0; i < N; i++) {
        const v = samples[samples.length - N + i] ?? 0
        re[i] = hann[i] * v
        power += v*v
        if (i % 4 === 0) wave[i/4] = Math.max(1, Math.min(255, Math.round(128 + v*280)))
      }
      im.fill(0)
      fft(re, im)
      spectrum.fill(0)
      target.fill(0)
      for (let k = 1; k <= N / 2; k++) {
        const hz = k * rate / N
        const band = hz < 270 ? 1 : hz < 3200 ? 2 : 3
        const amplitude = Math.sqrt(re[k]*re[k] + im[k]*im[k]) * 4 / N
        const strength = Math.max(0, Math.min(1, 1 + Math.log10(amplitude + 1e-6) / 3))
        const column = Math.min(31, columns[k])
        spectrum[column] = Math.max(spectrum[column], strength)
        target[band] = Math.max(target[band], strength)
      }
      const rms = Math.sqrt(power / N)
      target[0] = Math.min(1, Math.sqrt(rms * 3))
      // Detect the leading edge before applying the display's soft release.
      this.attack = Math.max(this.attack, Math.min(1, (rms - this.previous) / (0.065 + this.previous)))
      this.previous = rms
    }
    const follow = (v: number, to: number) => to + (v - to) * Math.exp(-dt / (v < to ? 0.024 : 0.16))
    this.level = follow(this.level, target[0])
    this.bass = follow(this.bass, target[1])
    this.middle = follow(this.middle, target[2])
    this.treble = follow(this.treble, target[3])
  }
}
