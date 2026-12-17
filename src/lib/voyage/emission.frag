#version 300 es
precision highp float;
precision highp int;
#include "light.glsl"
in vec2 plumeUV;
uniform vec3 axis[4];
uniform vec4 frame;
flat in int index;
in vec2 corner;
in vec2 pos;

float hash(vec2 v) {
  vec3 p = fract(v.xyx * vec3(.1031, .1030, .0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise(vec2 v) {
  vec2 i = floor(v), s = fract(v);
  s = s*s*(3.0 - 2.0*s);
  return mix(mix(hash(i), hash(i + vec2(1,0)), s.x),
             mix(hash(i + vec2(0,1)), hash(i + 1.0), s.x), s.y);
}

float falloff(vec2 delta, float radius) {
  return 1.0 / (1.0 + dot(delta, delta) / (radius*radius));
}

// Anamorphic flare from an actual lamp, including the compact white filament.
vec3 glint(vec2 delta, vec3 color, float power) {
  vec2 d = abs(delta);
  float core = falloff(d, .94);
  float halo = falloff(d, 6.5) + .22 * falloff(d, 19.0);
  float streak = falloff(d * vec2(.045, 1.0), .88);
  return (vec3(2.7 * core) + color * (.64 * halo + .65 * streak)) * power;
}

// Perspective foreshortens each bell to an ellipse. Turbulent propellant
// expands behind the lip, with compact shock diamonds in the hot core.
vec3 jet(float facing, float drive, float hit, float high) {
  vec2 p = plumeUV;
  float projected = sqrt(max(0., 1. - facing*facing));
  float x = max(0.0, p.x);
  float reach = .2 + projected * (1.25 + 7. * sqrt(drive) + 1.65 * hit);
  vec2 flow = vec2(x * 1.65 - time * 15.0, p.y * 7.5 + 17.3 * float(index));
  float gas = noise(flow)*.60 + noise(flow*2.4 + 17.)*.28 + noise(flow*4.9)*.12;
  float wave = cos(5.6*x + .42*x*x - time*1.3 + (gas-.5)*3.8);
  float y = abs(p.y + (gas-.5)*x*.095);
  float width = .89 + (gas-.5)*.22 + x*.045 + .08*wave;
  float plume = (1.0 - smoothstep(.1, reach, x)) * (1.0 - smoothstep(.01, width, y));
  plume *= smoothstep(-.15, .24, p.x) * (.28 + gas*.95 + .13*wave);
  float spine = exp(-y*y*12.) * (1.-smoothstep(.0,reach*.81,x));
  plume += smoothstep(-.19,.32,p.x)*spine*(.36 + .36*gas);
  float aperture = length(p * vec2(1./max(.12, abs(facing)),1.));
  float core = (1.-smoothstep(.04,.93,aperture)) + .38*exp(-7.*abs(aperture-.78));
  core *= smoothstep(-.15,.15,facing);
  plume *= smoothstep(.01,.26,projected);
  vec3 ion = mix(vec3(.06, .34, 1.), tint[2], .33);
  float power = .07 + .88*sqrt(drive) + .24*hit;
  vec3 flame = mix(ion, vec3(.78,.94,1.), smoothstep(.0, 1.2, plume + core));
  return power * (flame*(1.32*plume + 1.04*core)*(.87+.65*high) + ion*falloff(p,1.25)*.32);
}

void main() {
  vec3 light;
  if (index < 9) {
    int i = index / 3;
    int j = index % 3;
    vec3 power = intensity(i) * vec3(1.,.72,.73);
    light = glint(pos-lamp[index].xy, tint[i], power[j]);
  } else {
    int i = index - 9;
    float drive = max(.62*level.z + .38*bands[2].x, max(bands[0].x, bands[1].x)*.68);
    light = jet(axis[i].z, drive, bands[2].w, bands[2].z);
  }
  vec2 edge = min(corner, 1.-corner);
  vec2 sides = min(pos-frame.xy, frame.xy+frame.zw-pos);
  light *= fx * smoothstep(0.,.095,min(edge.x,edge.y)) * smoothstep(0.,42.,min(sides.x,sides.y));
  outColor = vec4(light,max(light.r,max(light.g,light.b)));
}
