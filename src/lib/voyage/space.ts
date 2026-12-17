/** The light pass accumulates trails from the VCO beacons and tractor beams.
 * The sky pass composites that light over the orbital backdrop and sound field. */
import { createStarlight } from './starlight'
import { CAMERAS, DISTANCE, transform } from './rig'
import type { SceneCamera } from './course'
import cloud from '../../assets/voyage/cloud.webp'
import orbit from './orbit.glsl?raw'
import { MAX_ROCKS } from './field'

export interface SpaceFrame {
  time: number
  decade: number
  lens: number
  scene: SceneCamera
  dt: number
  /** css px to canvas px */
  px: number
  /** per VCO: port x, y, beaming 0..1, open 0/1 */
  ports: [number, number, number, number][]
  /** per VCO: the last catch's x, y, seconds since, strength */
  flashes: [number, number, number, number][]
  /** per VCO level 0..1 */
  levels: [number, number, number]
  /** the low end, the top end, 0..1 */
  bass: number
  treble: number
  /** rocks: x, y, r, angle · vco, beam, seed, flags (1 pod, 2 its port open) */
  rocks: { a: [number, number, number, number]; b: [number, number, number, number] }[]
  lights: [number, number, number][]
  planet: [number, number, number]
  /** 0..1: how much of it all */
  amount: number
  /** 0..1: how long the light lingers */
  trails: number
  /** Seconds since the last change of ship. */
  warp: number
}

const COMMON = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_px;

uniform vec4 u_port[3];
uniform vec4 u_flash[3];
uniform vec3 u_lv;
uniform vec2 u_band;
uniform vec4 u_rock[${MAX_ROCKS}];
uniform vec4 u_rockB[${MAX_ROCKS}];
uniform int u_nrock;
uniform vec3 u_tint[3];
uniform float u_amt;
out vec4 o;

#define TAU 6.2831853
float aspect() { return u_res.x / u_res.y; }
vec2 screenP(vec2 frag) { return vec2(frag.x / u_res.y, 1.0 - frag.y / u_res.y); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}
// the dreamcoat: a cosine palette whose phases drift
vec3 dream(float t) { return 0.5 + 0.5 * cos(TAU * (t + vec3(0.0, 0.33, 0.67))); }
`

/** pass 1: the light, over last frame's drifted trails */
const LIGHT = COMMON + /* glsl */ `
uniform sampler2D u_prev;
uniform float u_keep;
uniform mat3 u_toLast;
uniform vec3 u_delta, u_gate, u_lastGate;
uniform float u_distance;
void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / u_res;
  vec2 p = screenP(frag);
  float t = u_time;
  // Reproject the luminous wake at the focal distance. A right drag
  // changes the view of the trail as well as the beacons producing it.
  vec3 ray = vec3((p-u_gate.xy)/u_gate.z, -1.);
  vec3 old = u_toLast * (ray*u_distance) + u_delta;
  vec2 back = u_lastGate.xy + old.xy*u_lastGate.z/max(.001,-old.z);
  back = vec2(back.x/aspect(),1.-back.y);
  float inside = step(old.z,-.001) * step(0.,min(back.x,back.y)) * step(max(back.x,back.y),1.);
  vec3 prev = texture(u_prev, back).rgb * u_keep * inside;

  vec3 e = vec3(0.0);
  // the ports: a pulse each, louder as its VCO is; blazing while it pulls
  for (int i = 0; i < 3; i++) {
    vec4 P = u_port[i];
    float d = length(p - P.xy);
    float lv = u_lv[i];
    float pulse = 0.5 + 0.5 * sin(t * 3.0 + float(i) * 2.1);
    e += u_tint[i] * (0.00035 + 0.0007 * lv + 0.0009 * P.z) / (d * d + 0.0016) * (0.35 + 0.25 * pulse) * (0.4 + 0.6 * P.w);
    // a catch: rings out of the port
    vec4 F = u_flash[i];
    if (F.w > 0.0 && F.z < 2.2) {
      float fd = length(p - F.xy);
      float rad = F.z * 0.55;
      float ring = exp(-pow((fd - rad) / (0.012 + F.z * 0.02), 2.0));
      e += u_tint[i] * ring * (1.0 - F.z / 2.2) * 1.4 * F.w;
      e += u_tint[i] * exp(-fd * 18.0) * max(0.0, 1.0 - F.z * 2.0) * 2.0;
    }
  }
  // Dust in the tractor beam brightens as the VCO pulls the rock in.
  for (int i = 0; i < ${MAX_ROCKS}; i++) {
    if (i >= u_nrock) break;
    vec4 R = u_rock[i];
    vec4 B = u_rockB[i];
    vec2 rp = R.xy;
    // its aura (the light leaves a smear behind it as it goes)
    float rd = length(p - rp);
    float glow = exp(-max(0.0, rd - R.z*.78) / (0.011 + 0.017 * u_lv[int(B.x + 0.5)]));
    vec3 tint = B.w >= 1.0 && mod(B.w, 2.0) >= 1.0 ? vec3(1.0, 0.82, 0.3) : u_tint[int(B.x + 0.5)];
    e += tint * glow * (B.w >= 2.0 ? .095 : .028);
    if (B.y < 0.0) continue;
    vec4 P = u_port[int(B.x + 0.5)];
    vec2 ab = rp - P.xy;
    float L = max(1e-4, length(ab));
    vec2 dir = ab / L;
    vec2 n = vec2(-dir.y, dir.x);
    vec2 pp = p - P.xy;
    float s = dot(pp, dir) / L;
    float off = dot(pp, n);
    float on = smoothstep(0.0, 0.08, B.y) * (1.0 - smoothstep(0.9, 1.0, B.y));
    if (s > -.04 && s < 1.08 && abs(off) < .18) {
      float w = mix(.007, R.z*1.1 + .009, clamp(s,0.,1.));
      float d = off/w;
      vec2 trail = vec2(s*L + t*.19, off);
      float dust = noise(trail*vec2(42.,125.) + B.z*123.);
      float haze = exp(-d*d*1.45) * (.23 + .62*dust);
      float core = exp(-abs(d)*9.) * (.86 + .4*u_lv[int(B.x+.5)]);
      float flecks = smoothstep(.82,1.,noise(trail*420.)) * exp(-d*d);
      float ends = smoothstep(-.04,.02,s) * (1.-smoothstep(.98,1.08,s));
      e += (tint*haze + mix(tint,vec3(1.),.46)*core + flecks) * on * ends;
    }
  }
  // (scaled so a light that stays put builds to about 1.6x itself, however long the trails)
  o = vec4(min(prev + e * u_amt * (1.0 - u_keep) * 1.6, vec3(4.0)), 1.0);
}
`

/** pass 2: the sky, light and film */
const SKY = COMMON + /* glsl */ `
uniform sampler2D u_light;
uniform vec3 u_planet;
uniform float u_warp;
const vec3 INK = vec3(0.141, 0.063, 0.212);
${orbit}
void main() {
  vec2 frag = gl_FragCoord.xy;
  float t = u_time;
  float grainAmt = 0.25 * u_amt;
  // gate weave: the whole frame sits a hair off, now and then
  vec2 weave = (vec2(hash12(vec2(floor(t * 12.0), 1.0)), hash12(vec2(floor(t * 12.0), 2.0))) - 0.5) * 0.9 * u_px * grainAmt;
  vec2 p = screenP(frag + weave);
  float A = aspect();

  vec3 col = orbit(p, t, A);
  // chromatic aberration in the light pass
  vec2 uv = frag / u_res;
  vec2 ca = ((uv - 0.5) * 0.004 + vec2(0.0012, 0.0)) * u_amt * 0.15;
  vec3 L = vec3(texture(u_light, uv + ca).r, texture(u_light, uv).g, texture(u_light, uv - ca).b);
  col += L * (1.0 - 0.25 * col);
  // grain, a flicker, the odd scratch and fleck of dust
  float g = hash12(frag + fract(t * 7.3) * 100.0) - 0.5;
  col += g * 0.06 * grainAmt + g * 0.012 * u_amt;
  col *= 1.0 - 0.025 * grainAmt * hash12(vec2(floor(t * 24.0), 9.0));
  float sx = hash12(vec2(floor(t * 3.0), 4.0));
  float scratch = smoothstep(1.2 * u_px, 0.0, abs(frag.x - sx * u_res.x)) * step(0.7, hash12(vec2(floor(t * 3.0), 6.0)));
  col = mix(col, vec3(1.0, 0.95, 0.85), scratch * 0.18 * grainAmt);
  vec2 dc = frag / (u_px * 3.0) + floor(t * 8.0) * 13.0;
  col = mix(col, INK, step(0.9993, hash12(floor(dc))) * 0.6 * grainAmt);
  // a new era: a flash and a ring of colour sweeping out
  float w = u_warp;
  if (w < 1.6) {
    float rr = length((uv - 0.5) * vec2(A, 1.0));
    col = mix(col, vec3(1.0), exp(-w * 5.0) * 0.85);
    col += dream(rr * 2.0 - w) * smoothstep(0.06, 0.0, abs(rr - w * 1.2)) * (1.0 - w / 1.6) * 0.8;
  }
  // the vignette
  vec2 vu = uv - 0.5;
  col *= 1.0 - dot(vu, vu) * 0.9;
  o = vec4(col, 1.0);
}
`

const VERT = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`

type Prog = { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }

// The two views are orthonormal. Map a camera ray through world space
// into a different camera without introducing a seam at the orbit wrap.
function relativeView(to: Float32Array, from: Float32Array) {
  const result = new Float32Array(9)
  for (let i=0; i<3; i++) for (let j=0; j<3; j++)
    result[i*3+j] = to[j]*from[i] + to[j+3]*from[i+3] + to[j+6]*from[i+6]
  return result
}

export class Space {
  lost = false
  private gl: WebGL2RenderingContext
  private cloud: WebGLTexture
  private dust = new Image()
  private stars: ReturnType<typeof createStarlight>
  private previous?: SceneCamera
  private light: Prog
  private sky: Prog
  private tex: WebGLTexture[] = []
  private fbo: WebGLFramebuffer[] = []
  private w = 0
  private h = 0
  private cur = 0
  private half = false

  static create(canvas: HTMLCanvasElement): Space | null {
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false })
    if (!gl) return null
    return new Space(canvas, gl)
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.gl = gl
    this.half = !!gl.getExtension('EXT_color_buffer_float')
    this.light = this.program(LIGHT)
    this.sky = this.program(SKY)
    // Keep a complete sampler even during decode or if loading fails.
    this.cloud = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.cloud)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([3, 6, 10, 255]))
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
    this.dust.onload = () => {
      if (this.lost) return
      gl.bindTexture(gl.TEXTURE_2D, this.cloud)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.dust)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    }
    this.dust.src = cloud
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    for (const prog of [this.light, this.sky]) {
      const loc = gl.getAttribLocation(prog.p, 'a')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    }
    this.stars = createStarlight(gl, false)
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      this.lost = true
    })
  }

  private program(fs: string): Prog {
    const gl = this.gl
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link')
    return { p, u: new Map() }
  }
  private loc(prog: Prog, name: string) {
    if (!prog.u.has(name)) prog.u.set(name, this.gl.getUniformLocation(prog.p, name))
    return prog.u.get(name)!
  }

  private targets(w: number, h: number) {
    const gl = this.gl
    if (w === this.w && h === this.h && this.tex.length) return
    this.w = w
    this.h = h
    for (const t of this.tex) gl.deleteTexture(t)
    for (const f of this.fbo) gl.deleteFramebuffer(f)
    this.tex = []
    this.fbo = []
    for (let i = 0; i < 2; i++) {
      const t = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, t)
      if (this.half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      const f = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      this.tex.push(t)
      this.fbo.push(f)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private common(prog: Prog, f: SpaceFrame, w: number, h: number) {
    const gl = this.gl
    gl.useProgram(prog.p)
    gl.uniform2f(this.loc(prog, 'u_res'), w, h)
    gl.uniform1f(this.loc(prog, 'u_time'), f.time)
    gl.uniform1f(this.loc(prog, 'u_px'), f.px)
    gl.uniform4fv(this.loc(prog, 'u_port'), f.ports.flat())
    gl.uniform4fv(this.loc(prog, 'u_flash'), f.flashes.flat())
    gl.uniform3fv(this.loc(prog, 'u_lv'), f.levels)
    gl.uniform2f(this.loc(prog, 'u_band'), f.bass, f.treble)
    if (prog === this.light) {
      const n = Math.min(MAX_ROCKS, f.rocks.length)
      const a = new Float32Array(MAX_ROCKS * 4)
      const b = new Float32Array(MAX_ROCKS * 4)
      for (let i = 0; i < n; i++) {
        a.set(f.rocks[i].a, i * 4)
        b.set(f.rocks[i].b, i * 4)
      }
      gl.uniform4fv(this.loc(prog, 'u_rock'), a)
      gl.uniform4fv(this.loc(prog, 'u_rockB'), b)
      gl.uniform1i(this.loc(prog, 'u_nrock'), n)
    }
    gl.uniform3fv(this.loc(prog, 'u_tint'), f.lights.flat())
    gl.uniform1f(this.loc(prog, 'u_amt'), f.amount)
  }

  frame(f: SpaceFrame) {
    const gl = this.gl
    if (this.lost || gl.isContextLost()) {
      this.lost = true
      return
    }
    const w = gl.drawingBufferWidth
    const h = gl.drawingBufferHeight
    this.targets(w, h)
    const prev = this.cur
    const next = 1 - prev
    // 1: the light
    this.common(this.light, f, w, h)
    const { scene } = f
    const previous = this.previous ?? scene
    this.previous = scene
    const [dx,dy,dz] = scene.eye.map((x,i) => x - previous.eye[i])
    gl.uniformMatrix3fv(this.loc(this.light, 'u_toLast'), false, relativeView(previous.view, scene.view))
    gl.uniform3fv(this.loc(this.light, 'u_delta'), transform(previous.view, [dx,dy,dz]))
    gl.uniform3fv(this.loc(this.light, 'u_gate'), scene.gate)
    gl.uniform3fv(this.loc(this.light, 'u_lastGate'), previous.gate)
    gl.uniform1f(this.loc(this.light, 'u_distance'), DISTANCE)
    gl.uniform1f(this.loc(this.light, 'u_keep'), Math.pow(.78 + .18*f.trails, f.dt*60))
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.tex[prev])
    gl.uniform1i(this.loc(this.light, 'u_prev'), 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[next])
    gl.viewport(0, 0, w, h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    // Reuse the old buffer once its trails have been sampled. The planets
    // in the sky pass then occlude the stars without occluding the beams.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[prev])
    gl.clear(gl.COLOR_BUFFER_BIT)
    this.stars.draw(scene, f.time, f.treble)
    // 2: the sky, with it
    this.common(this.sky, f, w, h)
    gl.bindTexture(gl.TEXTURE_2D, this.tex[next])
    gl.uniform1i(this.loc(this.sky, 'u_light'), 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.cloud)
    gl.uniform1i(this.loc(this.sky, 'u_cloud'), 1)
    gl.uniform1f(this.loc(this.sky, 'u_decade'), f.decade)
    gl.uniform1f(this.loc(this.sky, 'u_lens'), f.lens)
    gl.uniformMatrix3fv(this.loc(this.sky, 'u_home'), false, relativeView(CAMERAS[0], scene.view))
    gl.uniform3fv(this.loc(this.sky, 'u_gate'), scene.gate)
    gl.uniform1f(this.loc(this.sky, 'u_focal'), scene.homeFocal)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.tex[prev])
    gl.uniform1i(this.loc(this.sky, 'u_stars'), 2)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform3fv(this.loc(this.sky, 'u_planet'), f.planet)
    gl.uniform1f(this.loc(this.sky, 'u_warp'), Math.max(0, f.warp))
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.cur = next
  }

  dispose() {
    const gl = this.gl
    this.stars.dispose()
    this.dust.onload = null
    gl.deleteTexture(this.cloud)
    for (const t of this.tex) gl.deleteTexture(t)
    for (const f of this.fbo) gl.deleteFramebuffer(f)
    gl.deleteProgram(this.light.p)
    gl.deleteProgram(this.sky.p)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
