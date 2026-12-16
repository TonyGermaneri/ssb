import { createProgramInfo, createTexture, setUniforms } from 'twgl.js'
import { FLEET, HEIGHT, WIDTH } from './fleet'
import { rgb } from './ship'
import type { VoyageSignal } from './signal'
import fragment from './hull.frag?raw'

// Room for engine plumes at the left and lens glow beyond all four edges.
export const FRAME = { x: -150, y: -25, w: WIDTH + 200, h: HEIGHT + 50 }

const vertex = `#version 300 es
out vec2 pos;
uniform vec4 frame;
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
  gl_Position = vec4(corner * 2. - 1., 0., 1.);
  pos = frame.xy + vec2(corner.x, 1.-corner.y) * frame.zw;
}`

/** One program and one resident plate across all decade changes. */
export function createHull(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false })
  if (!gl) return null
  const program = createProgramInfo(gl, [vertex, fragment])
  if (!program) return null
  gl.useProgram(program.program)
  const bands = new Float32Array(12)
  const level = new Float32Array(3)
  const beam = new Float32Array(3)
  const frame = [FRAME.x, FRAME.y, FRAME.w, FRAME.h]
  let plate: WebGLTexture | null = null
  return {
    load(id: string, image: HTMLImageElement) {
      gl.deleteTexture(plate)
      plate = createTexture(gl, { src: image, wrap: gl.CLAMP_TO_EDGE, min: gl.LINEAR_MIPMAP_LINEAR, mag: gl.LINEAR })
      const model = FLEET[id]
      const nozzle = new Float32Array(9)
      nozzle.set(model.engines.flat())
      setUniforms(program, {
        plate, frame, size: [WIDTH, HEIGHT], nozzle,
        lamp: model.sections.flatMap(([top, main, keel]) => [...top, ...main, ...keel]),
        tint: model.lights.flatMap(rgb),
      })
    },
    draw(time: number, signals: VoyageSignal[], beaming: boolean[], fx: number) {
      if (!plate || gl.isContextLost()) return
      for (let i = 0; i < 3; i++) {
        const v = signals[i]
        bands[4*i] = v.bass
        bands[4*i+1] = v.middle
        bands[4*i+2] = v.treble
        bands[4*i+3] = v.attack
        level[i] = v.level
        beam[i] = Number(beaming[i])
      }
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      setUniforms(program, { bands, level, beam, time, fx })
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    dispose() {
      gl.deleteTexture(plate)
      gl.deleteProgram(program.program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
