import { loadAsteroids } from './asteroids'
import type { SceneCamera } from './course'
import type { Port, Rock } from './field'
import { unpackMesh } from './picking'
import { createProgramInfo, createTexture, setUniforms } from 'twgl.js'
import { HEIGHT, WIDTH, type Miniature } from './fleet'
import { CAMERAS, DISTANCE, type Rig } from './rig'
import { rgb } from './ship'
import type { VoyageSignal } from './signal'
import vertex from './hull.vert?raw'
import fragment from './hull.frag?raw'
import emitVertex from './emission.vert?raw'
import emitFragment from './emission.frag?raw'
import light from './light.glsl?raw'

// Include the swept bow, masts and engine wash at full pitch and yaw.
export const FRAME = { x: -170, y: -104, w: WIDTH + 340, h: HEIGHT + 208 }
const shared = (shader: string) => shader.replace('#include "light.glsl"', light)

/** One indexed hull, then one instanced draw for all the navigation lights
 * and drive plumes. Both passes use the same perspective and depth buffer. */
export function createHull(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true })
  if (!gl) return null
  const hull = createProgramInfo(gl, [vertex, shared(fragment)])
  const lights = createProgramInfo(gl, [emitVertex, shared(emitFragment)])
  if (!hull || !lights) return null
  const vao = gl.createVertexArray()
  const vbo = gl.createBuffer()
  const tags = gl.createBuffer()
  const ibo = gl.createBuffer()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 3, gl.SHORT, false, 8, 0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 1, gl.UNSIGNED_SHORT, false, 8, 6)
  gl.bindBuffer(gl.ARRAY_BUFFER, tags)
  gl.enableVertexAttribArray(2)
  gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, false, 1, 0)
  gl.bindVertexArray(null)
  gl.enable(gl.DEPTH_TEST)
  gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const bands = new Float32Array(12)
  const level = new Float32Array(3)
  const beam = new Float32Array(3)
  // The rocks and ship share a single depth buffer, including during an orbit.
  const loading = new AbortController()
  let asteroids: Awaited<ReturnType<typeof loadAsteroids>>
  loadAsteroids(gl, loading.signal).then(belt => {
    if (loading.signal.aborted) belt?.dispose()
    else asteroids = belt
  }).catch(error => {
    if (!loading.signal.aborted) console.warn('[voyage] Asteroid field unavailable', error)
  })
  let colors: number[][] = []
  const camera = CAMERAS.flatMap((m) => Array.from(m))
  const textures: WebGLTexture[] = []
  let count = 0
  return {
    load(model: Miniature, mesh: ArrayBuffer, images: HTMLImageElement[]) {
      const { vertices, indices, parts } = unpackMesh(mesh)
      count = indices.length
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, tags)
      gl.bufferData(gl.ARRAY_BUFFER, parts, gl.STATIC_DRAW)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
      gl.bindVertexArray(null)
      for (const t of textures) gl.deleteTexture(t)
      textures.length = 0
      for (const [i, src] of images.entries()) {
        const map = i % 2 === 1
        textures.push(createTexture(gl, {
          src, wrap: gl.CLAMP_TO_EDGE, min: map ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
          mag: gl.LINEAR, auto: !map, colorspaceConversion: gl.NONE,
        }))
      }
      colors = model.lights.map(rgb)
      const common = { tint: colors.flat(), distanceToShip: DISTANCE }
      const maps = Object.fromEntries(textures.map((texture, i) => [
        (i % 2 ? 'map' : 'film') + Math.floor(i/2), texture,
      ]))
      gl.useProgram(hull.program)
      setUniforms(hull, { ...common, ...maps, camera, gate: model.views.flat(), size: [WIDTH, HEIGHT] })
      gl.useProgram(lights.program)
      setUniforms(lights, common)
    },
    draw(time: number, signals: VoyageSignal[], beaming: boolean[], fx: number, lens: number, rig: Rig, selection: Float32Array,
         scene: SceneCamera, rocks: Rock[], ports: Port[]) {
      if (!count || gl.isContextLost()) return
      for (let i = 0; i < 3; i++) {
        const v = signals[i]
        bands[4*i] = v.bass
        bands[4*i+1] = v.middle
        bands[4*i+2] = v.treble
        bands[4*i+3] = v.attack
        level[i] = v.level
        beam[i] = Number(beaming[i])
      }
      const common = { bands, level, beam, time, fx, lamp: rig.lamps, frame: scene.film }
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.useProgram(hull.program)
      setUniforms(hull, { ...common, selection, view: rig.view, projection: rig.gate, lens, weights: rig.weights })
      gl.bindVertexArray(vao)
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0)
      gl.bindVertexArray(null)
      asteroids?.draw(scene, rocks, ports, signals, colors, fx)
      gl.useProgram(lights.program)
      setUniforms(lights, { ...common, nozzle: rig.jets, axis: rig.axes })
      gl.enable(gl.BLEND)
      gl.depthMask(false)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 9 + rig.model.jets.length)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    },
    dispose() {
      loading.abort()
      asteroids?.dispose()
      for (const t of textures) gl.deleteTexture(t)
      gl.deleteBuffer(tags)
      gl.deleteBuffer(vbo)
      gl.deleteBuffer(ibo)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(hull.program)
      gl.deleteProgram(lights.program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
