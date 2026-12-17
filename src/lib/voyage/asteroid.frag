#version 300 es
precision highp float;
precision highp sampler2DArray;

in vec3 stone;
uniform mat3 rotation, view;
uniform vec4 body;
uniform float distanceToShip;
uniform sampler2DArray relief, deposits;
uniform vec3 sun, port, tint, pigment;
uniform float layer, lod, level, beam, pod, openPort, amount;
out vec4 color;

// Sample the sculpt in its own coordinates. Explicit LOD avoids a blurred
// stripe where longitude wraps as the body turns across the terminator.
vec3 uv(vec3 p) {
  vec2 size = vec2(textureSize(relief, 0).xy);
  float latitude = acos(clamp(p.z, -1., 1.)) / 3.14159265;
  return vec3(atan(p.y,p.x+1.e-8)/6.28318531 + .5/size.x, (latitude*(size.y-1.)+.5)/size.y, layer);
}

// March toward the moving key light through the high resolution radial
// displacement, so crater walls cast shadows across their floors.
float visibility(vec3 p, vec3 l) {
  float clear = 1., stepSize = .029;
  for (int j=0; j<9; ++j) {
    vec3 samplePoint = p + stepSize*l;
    float r = length(samplePoint);
    if (r > 1.2) break;
    float height = 1.25 * textureLod(relief, uv(samplePoint/r), lod).a;
    clear = min(clear, smoothstep(-.12, .12, (r-height+.009)/stepSize));
    stepSize *= 1.57;
  }
  return clear;
}

void main() {
  vec3 radial = normalize(stone);
  vec3 coord = uv(radial);
  vec4 sampleN = textureLod(relief, coord, lod);
  vec4 mineral = textureLod(deposits, coord, lod);
  mat3 surface = view * rotation;
  vec3 n = normalize(surface * (sampleN.rgb*2.-1.));
  vec3 eye = normalize(vec3(0.,0.,distanceToShip) - view*(body.xyz + body.w*rotation*stone));
  float diffuse = max(0., dot(n,sun));
  float shadow = diffuse > 0. ? visibility(radial * sampleN.a*1.25, sun*surface) : 0.;
  float ao = mineral.a;
  float ore = mineral.g;
  float grit = mineral.b;
  float grazing = 1.-max(dot(n,eye),0.);
  float rim = grazing*grazing*grazing;
  vec3 albedo = mix(pigment, vec3(.97,.87,.72), .32*grit) * mineral.r;
  vec3 light = vec3(1.36,1.19,1.02) * diffuse * shadow;
  // Cool planetary bounce and a broad grazing rim from the dust lane.
  vec3 edge = normalize(vec3(-.72,-.48,-.50));
  float side = max(0.,dot(n,edge));
  light += ao * (vec3(.122,.16,.205) + vec3(.07,.135,.21)*max(0.,n.y)
            + vec3(.42,.59,.77) * side * (.53 + 1.25*rim));
  vec3 reflected = reflect(-eye,n);
  float glint = pow(max(0.,dot(reflected,sun)),24.) * shadow;
  vec3 lit = albedo * light * (.45+.55*ao);
  lit += vec3(1.,.95,.88) * glint * (.06+.31*grit+.4*ore);
  // The corresponding port lights the facing rock. During a lock the
  // moving beam rakes across the surface instead of washing it out.
  float facing = max(0.,dot(n,port));
  float power = (.10+.4*level)*openPort + 1.35*beam;
  lit += amount*tint * (power * facing * (albedo+.12) + rim*ao*(.075+.13*openPort+.25*beam));
  if (pod > .5) {
    // A garden pod has warm light in mineral fractures, including on the dark side.
    float vein = smoothstep(.10,.68-min(lod*.073,.29),ore);
    lit += vec3(1.,.48,.1)*(.14*ao + (.45+.56*level+.65*beam)*vein);
    lit += vec3(.52,.48,.26)*vein*vein;
  }
  lit = min(lit,.78) + .22*(1. - exp(-max(lit-.78,0.)/.22));
  color = vec4(lit,1.);
}
