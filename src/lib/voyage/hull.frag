#version 300 es
precision highp float;

in vec2 pos;                 // 700 units across the miniature, y down
uniform sampler2D plate;
uniform vec2 size;
uniform vec3 tint[3];
uniform vec2 lamp[9];        // beacon, running light and keel for each section
uniform vec3 nozzle[3];      // x, y, aperture radius
uniform vec4 bands[3];       // low, middle, high, attack
uniform vec3 level;
uniform vec3 beam;
uniform float time;
uniform float fx;
out vec4 outColor;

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

// Turbulent gas advected aft. The shock cells tighten with distance and the
// bright throat illuminates the metal on the other side of the aperture.
vec3 jet(vec3 engine, float drive, float hit, float high) {
  vec2 p = (engine.xy - pos) / engine.z;
  float x = max(0.0, p.x);
  float reach = 1.6 + 7.0 * drive + 2.3 * hit;
  vec2 flow = vec2(x * 1.35 - time * 13.0, p.y * 6.0);
  float gas = noise(flow) * .63 + noise(flow * 2.7 + 17.0) * .37;
  float cell = sin(5.8*x + .45*x*x);
  float width = .87 + (gas - .5) * .28 + x * .075 - .14 * cell;
  float y = abs(p.y + (gas - .5) * x * .13);
  float plume = (1.0 - smoothstep(0.0, reach, x)) * (1.0 - smoothstep(.05, width, y));
  plume *= smoothstep(-.18, .03, p.x) * (.48 + gas * .84 + .14 * cell);
  float hot = exp(-12.0 * abs(p.x)) * (1.0 - smoothstep(.3, .95, y));
  float spill = falloff(p, 1.15);
  vec3 ion = mix(vec3(.16, .46, 1.), tint[2], .35);
  vec3 flame = mix(ion, vec3(.85, .98, 1.), smoothstep(.25, 1.0, plume + hot));
  return (.18 + drive + .56 * hit) * (flame * (plume + hot) * (1.6 + high) + ion * spill * .54);
}

void main() {
  vec2 uv = pos / size;
  vec4 sampleColor = texture(plate, uv);
  float mask = sampleColor.a * step(0.0, min(min(uv.x, uv.y), min(1.0-uv.x, 1.0-uv.y)));
  vec3 base = sampleColor.rgb;
  float luma = dot(base, vec3(.2126, .7152, .0722));
  // Screen differentials pick out rivets, window edges and the ribs of the
  // freight pods. They catch a moving highlight without distorting the plate.
  vec3 normal = normalize(vec3(-dFdx(luma), dFdy(luma), .15));
  float rim = clamp((dFdy(mask) * -1.0 - dFdx(mask)) * 2.5, 0.0, 1.0);
  vec3 surface = base * mix(vec3(1.11, 1.13, 1.2), vec3(.63, .75, .91), smoothstep(.30, .88, uv.y));
  surface += vec3(.5, .74, .95) * rim;
  vec3 emission = vec3(0);
  for (int i = 0; i < 3; ++i) {
    vec4 b = bands[i];
    vec3 light = tint[i];
    vec2 beacon = pos - lamp[3*i];
    vec2 cabin = pos - lamp[3*i+1];
    vec2 keel = pos - lamp[3*i+2];
    float activity = .45 * level[i] + .55 * b.y;
    float strobe = pow(max(0.0, sin(time * 3.3 + float(i)*2.1)), 16.0);
    emission += glint(beacon, light, .24 + .38*strobe + 1.1*b.z + 1.25*b.w + beam[i]);
    emission += glint(cabin, light, .17 + .95*activity + .55*b.w);
    emission += glint(keel, light, .12 + b.x + .7*b.w);
    float flood = falloff(cabin, 62.0) * (activity + b.w * .56) + falloff(keel, 37.0) * b.x;
    vec3 halfDir = normalize(vec3(sin(time*.64 + float(i)*1.7), -.55, .91));
    float shine = pow(max(0.0, dot(normal, halfDir)), 12.0);
    // An expanding pool of reflected light follows a note's onset.
    float ripple = (length(cabin) - (1.0-b.w)*110.0) / 15.0;
    flood += b.w * exp(-ripple*ripple);
    surface += light * fx * (flood * (.13 + .36*luma + shine*.7) + falloff(beacon, 45.0)*(.3*b.z + beam[i]*.38));
  }
  if (pos.x < 118.0) {
    float drive = max(.62*level.z + .38*bands[2].x, max(bands[0].x, bands[1].x)*.68);
    for (int i=0; i<3; i++) {
      if (nozzle[i].z > 0.0) emission += (1.0 - smoothstep(55., 118., pos.x)) * jet(nozzle[i], drive, bands[2].w, bands[2].z);
    }
  }
  // Roll the highlights off gently and keep radiance outside the silhouette
  // representable on surfaces that enforce premultiplied alpha.
  vec3 rgb = surface * mask + emission * fx;
  rgb *= smoothstep(-150.0, -90.0, pos.x) * (1.0 - smoothstep(726.0, 750.0, pos.x));
  rgb *= smoothstep(-25.0, 0.0, pos.y) * (1.0 - smoothstep(size.y, size.y + 25.0, pos.y));
  rgb = min(rgb, .76) + .24 * (1. - exp(-max(rgb - .76, 0.) / .24));
  outColor = vec4(rgb, max(mask, max(rgb.r, max(rgb.g, rgb.b))));
}
