import { CAMERA } from './projections'

export const RAD = Math.PI / 180
export const HOME = {
  azimuth: Math.atan2(-CAMERA[0], -CAMERA[1]),
  elevation: Math.atan2(CAMERA[2], Math.hypot(CAMERA[0], CAMERA[1])),
}

/** World-space camera angles in radians. Deliberately independent of Flight
 * so dragging (or resetting) never writes to the audio-driven integrators. */
export class OrbitCamera {
  azimuth = HOME.azimuth
  elevation = HOME.elevation
  zoom = 1
  offsetX = 0
  offsetY = 0

  /** Zoom around the indicated point, measured from the ship in screen heights.
   * Ease the framing back to the centre when pulling out to a wide shot. */
  dolly(deltaPixels: number, x = 0, y = 0) {
    const next = Math.min(2.5, Math.max(.55, this.zoom * Math.exp(-deltaPixels / 480)))
    const anchor = (pos: number, offset: number) => {
      if (next <= 1) return 0
      if (next < this.zoom) return offset * (next-1) / (this.zoom-1)
      return offset - pos * (next/Math.max(1, this.zoom)-1)
    }
    this.offsetX = anchor(x, this.offsetX)
    this.offsetY = anchor(y, this.offsetY)
    this.zoom = next
  }

  drag(dx: number, dy: number, height: number) {
    const k = Math.PI / Math.max(240, height)
    this.azimuth = (this.azimuth + dx*k) % (2*Math.PI)
    this.elevation = Math.max(-85*RAD, Math.min(85*RAD, this.elevation + dy*k))
  }

  /** Subtle parallax for the distant sky. A full orbit closes seamlessly. */
  get backdrop(): [number, number] {
    const angle = this.azimuth - HOME.azimuth
    return [.38 * Math.sin(angle), .24 * Math.sin(this.elevation - HOME.elevation) + .06 * (1 - Math.cos(angle))]
  }

  reset() {
    this.offsetX = this.offsetY = 0
    this.zoom = 1
    this.azimuth = HOME.azimuth
    this.elevation = HOME.elevation
  }
}
