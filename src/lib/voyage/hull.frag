#version 300 es
precision highp float;
#include "light.glsl"

in vec3 ship;
in vec3 paint;
flat in float lift;
uniform mat3 view;
uniform mat3 camera[8];
uniform vec3 gate[8];
uniform vec3 projection;
uniform float distanceToShip;
uniform float lens;
uniform vec2 size;
uniform sampler2D film0, film1, film2;
uniform sampler2D map0, map1, map2;
uniform sampler2D film3, film4, film5, film6, film7;
uniform sampler2D map3, map4, map5, map6, map7;
uniform float weights[8];

// Project each fragment back into the Cycles exposures. Reject samples of
// foreground machinery by depth, so a pipe never gets painted on the wall
// it used to hide. Blend the remaining views in the ship's own coordinates.
void exposure(sampler2D film, sampler2D surface, int i, float range, float bias,
              inout vec3 color, inout vec3 normal, inout float total) {
  if (weights[i] < .0001) return;
  vec3 p = camera[i] * ship;
  vec2 uv = (gate[i].xy + p.xy * gate[i].z / (distanceToShip - p.z)) / size;
  vec4 albedo = texture(film, uv, bias);
  vec3 record = textureLod(surface, uv, 0.).rgb * 2. - 1.;
  float dz = abs(record.z * range - p.z);
  float confidence = 1. - smoothstep(2.5, 10., dz);
  float w = weights[i] * albedo.a * confidence;
  vec3 n = vec3(record.xy, sqrt(max(.001, 1. - dot(record.xy,record.xy))));
  color += w * albedo.rgb;
  normal += w * (n * camera[i]);
  total += w;
}

// Local irradiance in camera space. Each light has its own position along the
// optical axis, so a rail in front of a bright window can still be in shadow.
float lightAt(vec3 delta, vec3 n, float radius, float gloss) {
  float d2 = dot(delta,delta);
  vec3 l = delta * inversesqrt(max(.001,d2));
  float diffuse = max(0.,dot(n,l));
  vec3 h = normalize(l+vec3(0.,0.,1.001));
  float spec = pow(max(0.,dot(n,h)), gloss);
  return (diffuse*.48 + spec*1.65 + .04) / (1. + d2 / (radius*radius));
}

void main() {
  vec3 point = view * ship;
  float scale = projection.z / (distanceToShip - point.z);
  vec2 pos = projection.xy + point.xy * scale;
  float defocus = smoothstep(86.,264.,abs(point.z - 69.)) * smoothstep(.7,1.13,lens);
  float bias = .9 * defocus - .24;
  vec3 color = vec3(0), normal = vec3(0);
  float total = 0.;
  exposure(film0, map0, 0, 288., bias, color, normal, total);
  exposure(film1, map1, 1, 384., bias, color, normal, total);
  exposure(film2, map2, 2, 384., bias, color, normal, total);
  exposure(film3, map3, 3, 384., bias, color, normal, total);
  exposure(film4, map4, 4, 384., bias, color, normal, total);
  exposure(film5, map5, 5, 384., bias, color, normal, total);
  exposure(film6, map6, 6, 384., bias, color, normal, total);
  exposure(film7, map7, 7, 384., bias, color, normal, total);

  // A newly exposed recess can be hidden from every still camera.
  vec3 face = cross(dFdx(point), dFdy(point));
  face = normalize((face.z < 0. ? -face : face) + vec3(0.,0.,1.e-9));
  vec3 n = normalize(view * normal + face * max(.001, .025 - total));
  vec3 fill = paint * (.11 + .25 * max(0., dot(face, vec3(.53,-.8,.23))));
  color = mix(fill, color / max(.0001,total), smoothstep(0.,.028,total));
  float luma = dot(color,vec3(.2126,.7152,.0722));
  vec3 sky = normalize(vec3(.78*sin(time*.25), -.92, .28+.35*cos(time*.32)));
  float fresnel = pow(max(0., 1.-n.z), 3.);
  vec3 reflected = reflect(normalize(vec3(point.xy,point.z-distanceToShip)),n);
  float shine = pow(max(.0,dot(reflected,sky)),22.);
  float rim = smoothstep(.4, .96, dot(n,normalize(vec3(.48,-.93,-.2))));
  color += vec3(.37,.7,.96) * fx * (.16*rim + (.16 + .47*fresnel)*shine);
  color = mix(color,vec3(.26,.36,.46),.13 * smoothstep(115.,265.,69.-point.z)*fx);

  for (int i = 0; i < 3; ++i) {
    vec3 power = intensity(i);
    vec3 pixel = vec3(pos,point.z);
    vec3 toTop = (lamp[3*i]-pixel) * vec3(1.,1.,scale);
    vec3 toCabin = (lamp[3*i+1]-pixel) * vec3(1.,1.,scale);
    vec3 toKeel = (lamp[3*i+2]-pixel) * vec3(1.,1.,scale);
    float flood = power.y*lightAt(toCabin+vec3(0,-8,26), n, 51., 32.);
    flood += power.z*lightAt(toKeel+vec3(0,15,28), n, 46., 24.);
    flood += power.x*lightAt(toTop+vec3(0,-4,19), n, 41., 28.);
    float pulse = (length(toCabin) - (1.-bands[i].w)*120.) / 18.;
    flood += bands[i].w*exp(-pulse*pulse)*(.13+.39*shine);
    color += tint[i]*fx*flood*(.28+.61*luma);
  }
  // Lift the local exposure before the highlight roll-off. Preserve the
  // painted texture, specular detail and the colour of the VCO lighting.
  color = color * (1. + lift) + .075 * lift;
  color = min(color,.79) + .21*(1. - exp(-max(color-.79,0.)/.21));
  outColor = vec4(color,1.);
}
