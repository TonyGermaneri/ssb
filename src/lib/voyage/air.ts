import nebula from './nebula.glsl?raw'
import { HEIGHT, WIDTH, type Miniature } from './fleet'
import { rgb } from './ship'

const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
`
const VERT_FULL = /* glsl */ `#version 300 es
layout(location = 0) in vec2 a_corner;
out vec2 v_uv;
void main() { v_uv = a_corner * 0.5 + 0.5; gl_Position = vec4(a_corner, 0.0, 1.0); }`
const FRAG_AIR = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_sun; // px, top-left origin
uniform vec3 u_sunC;
uniform float u_dust;
uniform float u_shafts;
uniform float u_grain;
uniform float u_emf;
uniform float u_level;
out vec4 o;
${NOISE}
${nebula}
// the shafts' strength at a pixel
float shaft(vec2 p) {
  vec2 d = p - u_sun;
  vec2 direction = d / max(.0001, length(d));
  float dist = length(d) / u_res.y;
  float rays = pow(noise(direction * 9.0 + u_time * .05), 3.0) * 1.4 + pow(noise(direction * 23.0 + 4.0 - u_time * .08), 4.0);
  return rays * exp(-dist * 0.9) * smoothstep(0.0, 0.25, dist);
}
// one layer of dust: a mote per cell, drifting; near layers big and soft
float motes(vec2 p, float cell, float size, float soft, float seed) {
  vec2 g = p / cell;
  vec2 drift = vec2(u_time * 0.012 * (1.0 + seed), -u_time * 0.008);
  g += drift;
  vec2 id = floor(g);
  float v = 0.0;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 c = id + vec2(i, j);
      float h = hash12(c + seed * 31.0);
      if (h > 0.32) continue;
      vec2 at = c + vec2(hash12(c * 1.7 + seed), hash12(c * 2.3 - seed));
      at += 0.15 * vec2(sin(u_time * 0.3 + h * 20.0), cos(u_time * 0.23 + h * 17.0));
      float d = length(g - at) * cell / size;
      v += smoothstep(1.0, 1.0 - soft, d) * (0.4 + 0.6 * hash12(c + 9.1));
    }
  return v;
}
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
  float s = shaft(p) * u_shafts;
  vec3 col = u_sunC * s * 0.22;
  // dust: lit faintly everywhere, brightly in the shafts
  float light = 0.12 + 2.6 * s;
  float far = motes(p, u_res.y * 0.035, u_res.y * 0.0018, 0.4, 1.0);
  float mid = motes(p, u_res.y * 0.07, u_res.y * 0.004, 0.7, 2.0);
  float nearM = motes(p, u_res.y * 0.16, u_res.y * 0.018, 0.95, 3.0);
  col += u_sunC * (far * 0.45 + mid * 0.45 + nearM * 0.25) * light * u_dust;
  // grain: bright sparks of it (the dark half is the overlay's)
  float gr = hash12(p + fract(u_time * 37.0) * 400.0);
  col += vec3(pow(gr, 18.0)) * u_grain * 0.8;
  // EMF: an interference band rolling up, its tearing lines, worse with the level
  float band = exp(-pow((v_uv.y - fract(u_time * 0.06)) * 18.0, 2.0));
  float tear = step(0.985, hash12(vec2(floor(p.y / 3.0), floor(u_time * 24.0)))) * hash12(vec2(p.x * 0.01, u_time));
  col += vec3(0.55, 0.75, 1.0) * (band * 0.05 + tear * 0.12) * u_emf * (0.6 + u_level);
  if (u_fog > 0.) {
    vec2 screen = p / u_res.y;
    vec3 mist = nebula(screen);
    vec2 axis = (u_res*.5 - u_sun)/u_res.y;
    vec2 uv = (p - u_sun) / u_res.y;
    float ghosts = 0.;
    for (int i=1; i<=4; ++i) {
      float k = float(i);
      float r = length(uv - axis*(.4+.39*k)) / (.014 + k*.018);
      ghosts += .012*(1.-smoothstep(.85,1.08,r)) + .012*exp(-24.*abs(r-.94));
    }
    col += u_fog * (mist + vec3(.65,.79,1.) * (bokeh(screen/u_lens) + ghosts));
  }
  o = vec4(col, 1.0);
}`

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
    return s
  }
  const p = gl.createProgram()!
  gl.attachShader(p, make(gl.VERTEX_SHADER, vs))
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs))
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link')
  return p
}
type U = Record<string, WebGLUniformLocation | null>
const uniforms = (gl: WebGL2RenderingContext, p: WebGLProgram, names: string[]): U => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)]))

export interface AirFrame {
  time: number
  sun: [number, number]
  sunC: [number, number, number]
  dust: number
  shafts: number
  grain: number
  emf: number
  level: number
  fog: {
    model: Miniature
    deck: Float32Array
    amount: number
    lens: number
    pose: [number, number, number, number]
    power: number[]
  }
}

export class Air {
  private model?: Miniature
  private gl: WebGL2RenderingContext
  private p: WebGLProgram
  private u: U
  private vao: WebGLVertexArrayObject
  lost = false
  static create(canvas: HTMLCanvasElement): Air | null {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, alpha: false, antialias: false })
    if (!gl) return null
    try {
      return new Air(gl)
    } catch (e) {
      console.warn('[voyage]', e)
      return null
    }
  }
  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.p = program(gl, VERT_FULL, FRAG_AIR)
    this.u = uniforms(gl, this.p, ['u_res', 'u_time', 'u_sun', 'u_sunC', 'u_dust', 'u_shafts', 'u_grain', 'u_emf', 'u_level', 'u_fog', 'u_lens', 'u_pose', 'u_deck', 'u_bounds', 'u_light', 'u_power'])
    this.vao = gl.createVertexArray()!
    gl.bindVertexArray(this.vao)
    const b = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    gl.canvas.addEventListener('webglcontextlost', () => (this.lost = true))
  }
  frame(f: AirFrame) {
    const gl = this.gl
    const w = gl.canvas.width
    const h = gl.canvas.height
    gl.viewport(0, 0, w, h)
    gl.useProgram(this.p)
    gl.uniform2f(this.u.u_res, w, h)
    gl.uniform1f(this.u.u_time, f.time)
    gl.uniform2f(this.u.u_sun, f.sun[0], f.sun[1])
    gl.uniform3fv(this.u.u_sunC, f.sunC)
    gl.uniform1f(this.u.u_dust, f.dust)
    gl.uniform1f(this.u.u_shafts, f.shafts)
    gl.uniform1f(this.u.u_grain, f.grain)
    gl.uniform1f(this.u.u_emf, f.emf)
    gl.uniform1f(this.u.u_level, f.level)
    gl.uniform1f(this.u.u_fog, f.fog.amount)
    const { model, pose, power, lens } = f.fog
    if (this.model !== model) {
      this.model = model
      gl.uniform4fv(this.u.u_bounds, model.sections.flatMap(([x, y, r, b]) => [(x+r-WIDTH)/2, (y+b-HEIGHT)/2, (r-x)/2, (b-y)/2]))
      gl.uniform3fv(this.u.u_light, model.lights.flatMap(rgb))
    }
    gl.uniformMatrix3fv(this.u.u_deck, false, f.fog.deck)
    gl.uniform4fv(this.u.u_pose, pose)
    gl.uniform3fv(this.u.u_power, power)
    gl.uniform1f(this.u.u_lens, lens)
    gl.bindVertexArray(this.vao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }
  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

/** Film grain over the ship and sky. */
export function grainTile() {
  if (typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const tile = ctx.createImageData(256, 256)
  for (let i = 0; i < tile.data.length; i += 4) {
    tile.data[i] = tile.data[i + 1] = tile.data[i + 2] = 64 + Math.random() * 128
    tile.data[i + 3] = 255
  }
  ctx.putImageData(tile, 0, 0)
  return canvas.toDataURL()
}
