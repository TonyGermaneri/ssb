import { createProgramInfo, setUniforms } from 'twgl.js'
import type { SceneCamera } from './course'

/** Periodic volumes of points. Each star has fixed world coordinates.
 * Wrap only beyond the spherical fade, including on multi-hour drones. */
const vertex = `#version 300 es
uniform vec3 eye, gate;
uniform mat3 view;
uniform vec2 resolution;
uniform float time, level;
uniform bool foreground;
out vec3 tint;
out float halo;

vec4 random4(uint id) {
  uvec4 bits = id * uvec4(2246822519u,3266489917u,668265263u,374761393u);
  bits = (bits ^ (bits >> 16u)) * 2246822519u;
  bits = (bits ^ (bits >> 13u)) * 3266489917u;
  return vec4(bits ^ (bits >> 16u)) * (1./4294967296.);
}

void main() {
  int i = gl_VertexID;
  vec4 seed = random4(uint(i+1) + (foreground ? 100000u : 0u));
  float side = foreground ? 4800. : i < 32000 ? 168000. : i < 50000 ? 43000. : 16000.;
  vec3 p = view * (fract(seed.xyz - mod(eye,side)/side) - .5);
  float d = length(p);
  float fade = smoothstep(.10,.22,d) * (1.-smoothstep(.4,.5,d));
  float w = -p.z;
  vec2 screen = gate.xy*w + p.xy*gate.z;
  vec2 clip = vec2(2.*screen.x*resolution.y/resolution.x-w, w-2.*screen.y);
  gl_Position = vec4(clip,0., w);
  float size = resolution.y * gate.z / max(1.,side*d);
  float h = seed.w;
  if (foreground) {
    halo = smoothstep(.91,1.,h);
    gl_PointSize = clamp(size*(2.2+14.*halo),1.,56.);
    tint = vec3(.79,.86,1.) * fade * (.13-.075*halo) * level;
  } else {
    halo = smoothstep(.90,1.,h);
    gl_PointSize = clamp(4.7 + size*4. + 12.*halo, 4.7, 23.);
    float flicker = 1. + .13*sin(time*(1.2+h)+h*240.);
    tint = mix(vec3(1.,.81,.62),vec3(.65,.82,1.),fract(h*19.)) *
           (.29+.61*h*h+.57*halo) * flicker * fade * (1.+level*.32);
  }
}`
const fragment = `#version 300 es
precision highp float;
uniform bool foreground;
in vec3 tint;
in float halo;
out vec4 color;
void main() {
  vec2 q = gl_PointCoord - .5;
  float r = length(q);
  float light;
  if (foreground) {
    light = 1. - smoothstep(.08,.5,r) + halo*.32*exp(-80.*abs(r-.37));
  } else {
    light = exp(-dot(q,q)*(34.+127.*halo));
    light += halo * .58 * exp(-min(abs(q.x),abs(q.y))*54.-r*5.);
  }
  color = vec4(tint*light, 0.);
}`

export function createStarlight(gl: WebGL2RenderingContext, foreground: boolean) {
  const program = createProgramInfo(gl, [vertex, fragment])
  if (!program) throw new Error('Voyage star shader failed')
  // No vertex buffer. Avoid inheriting an enabled attribute from a fullscreen pass.
  const vao = gl.createVertexArray()
  return {
    draw({ view, gate, eye }: SceneCamera, time: number, level: number) {
      gl.useProgram(program.program)
      setUniforms(program, {
        eye, view, gate, time, level, foreground,
        resolution: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      })
      gl.bindVertexArray(vao)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      gl.drawArrays(gl.POINTS, 0, foreground ? 18000 : 60000)
      gl.disable(gl.BLEND)
      gl.bindVertexArray(null)
    },
    dispose() {
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program.program)
    },
  }
}
