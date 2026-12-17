import { createProgramInfo, setUniforms } from 'twgl.js'
import belt from '../../assets/voyage/asteroids.bin?url'
import type { SceneCamera } from './course'
import type { Port, Rock } from './field'
import type { VoyageSignal } from './signal'
import { DISTANCE, transform } from './rig'
import vertex from './asteroid.vert?raw'
import fragment from './asteroid.frag?raw'

/** One shared Blender icosphere index buffer, a sculpt per layer, then
 * normal/radius and albedo/ore/grit/occlusion arrays. See asteroids.py. */
export function unpackBelt(data: ArrayBuffer) {
  const [magic, count, vertices, indices, width, height] = new Uint32Array(data, 0, 6)
  const start = 24 + indices*2
  const offset = start + count*vertices*6
  const bytes = width * height * count * 4
  if (magic !== 0x31545341 || !count || !vertices || !indices || indices%3 ||
      !bytes || offset + bytes*2 !== data.byteLength) throw new Error('Invalid Voyage asteroid mesh')
  return {
    count, vertices, width, height,
    indices: new Uint16Array(data, 24, indices),
    positions: new Int16Array(data, start, count*vertices*3),
    relief: new Uint8Array(data, offset, bytes),
    deposits: new Uint8Array(data, offset+bytes, bytes),
  }
}

// A fixed oblique spin axis per body. During capture Field accelerates the
// same rotation, so there is no change of orientation at beam engagement.
export function tumble(seed: number, angle: number) {
  const a = seed*47.8, b = seed*83.2 + angle*.64
  const c = Math.cos(a), s = Math.sin(a), u = Math.cos(b), v = Math.sin(b)
  const tilt = .45 + .78*Math.sin(seed*63)
  const h = Math.cos(tilt), k = Math.sin(tilt)
  // Rz(a) Rx(tilt) Ry(b), column major.
  return [c*u-s*k*v, s*u+c*k*v, -h*v, -s*h, c*h, k, c*v+s*k*u, s*v-c*k*u, h*u]
}

const pigments = [
  [.91,.85,.75], [.68,.68,.69], [.89,.86,.84],
  [.72,.76,.67], [.92,.69,.56], [.73,.76,.82],
]

function direction(x: number, y: number, z: number) {
  const length = Math.hypot(x, y, z)
  return [x / length, y / length, z / length]
}

export async function loadAsteroids(gl: WebGL2RenderingContext, signal: AbortSignal) {
  const response = await fetch(belt, { signal })
  if (!response.ok || !response.body) throw new Error('Missing Voyage asteroid belt')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const data = await new Response(stream).arrayBuffer()
  if (signal.aborted || gl.isContextLost()) return
  return createAsteroids(gl, data)
}

export function createAsteroids(gl: WebGL2RenderingContext, data: ArrayBuffer) {
  const { count, vertices, indices, positions, width, height, relief, deposits } = unpackBelt(data)
  const program = createProgramInfo(gl, [vertex, fragment])
  if (!program) throw new Error('Voyage asteroid shader failed')
  const vao = gl.createVertexArray()
  const points = gl.createBuffer(), faces = gl.createBuffer()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, points)
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.bindVertexArray(null)
  const texture = (pixels: Uint8Array) => {
    const target = gl.TEXTURE_2D_ARRAY
    const tex = gl.createTexture()!
    gl.bindTexture(target, tex)
    gl.texImage3D(target, 0, gl.RGBA8, width, height, count, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.generateMipmap(target)
    return tex
  }
  const surface = texture(relief), material = texture(deposits)
  const length = indices.length
  return {
    draw(scene: SceneCamera, rocks: Rock[], ports: Port[], signals: VoyageSignal[], lights: number[][], amount: number) {
      if (!rocks.length) return
      const { aspect, view, gate } = scene
      gl.useProgram(program.program)
      setUniforms(program, {
        aspect, view, gate, relief: surface, deposits: material, amount, distanceToShip: DISTANCE,
        sun: direction(...scene.key),
      })
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, points)
      gl.enable(gl.CULL_FACE)
      for (const { x, y, r, vco, beam, seed, angle, payload, position, radius } of rocks) {
        if (!r || x < -1.25*r || x > aspect+1.25*r || y < -1.25*r || y > 1+1.25*r) continue
        const layer = Math.min(count-1, Math.floor(seed*count))
        const [a,b,c] = ports[vco].position
        const [dx,dy,dz] = transform(view, [a-position[0], b-position[1], c-position[2]])
        const pixels = Math.max(1, r*gl.drawingBufferHeight)
        setUniforms(program, {
          body: [...position, radius], rotation: tumble(seed,angle), layer,
          port: direction(dx,dy,dz || .001),
          pigment: pigments[layer % pigments.length], tint: lights[vco], level: signals[vco].level,
          lod: Math.max(0, Math.log2(height/(Math.PI*pixels))-.65),
          pod: Number(payload.kind === 'pod'), openPort: Number(ports[vco].open),
          beam: Math.max(0, Math.min(1, beam*10)),
        })
        gl.vertexAttribPointer(0,3,gl.SHORT,false,0,layer*vertices*6)
        gl.drawElements(gl.TRIANGLES,length,gl.UNSIGNED_SHORT,0)
      }
      gl.disable(gl.CULL_FACE)
      gl.bindVertexArray(null)
    },
    dispose() {
      gl.deleteBuffer(points)
      gl.deleteBuffer(faces)
      gl.deleteVertexArray(vao)
      gl.deleteTexture(surface)
      gl.deleteTexture(material)
      gl.deleteProgram(program.program)
    },
  }
}
