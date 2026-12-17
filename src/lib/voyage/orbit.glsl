// The distant dust lane, three closer moving star fields and a sidelit planet.
// x is measured in screen heights so the planet stays round on every display.
uniform sampler2D u_cloud;
uniform float u_decade;
uniform float u_lens;
uniform sampler2D u_stars;
uniform mat3 u_home;
uniform vec3 u_gate;
uniform float u_focal;

// A sky seen along world rays, including above the poles and behind the
// resting camera. Blend the three projections before any plane turns edge-on.
vec3 dustLane(vec2 p, float A) {
  float crop = .72 + .24*cos(u_decade * 2.1);
  vec2 tc = p * vec2(1./A,1.) * (u_focal * crop) + .5;
  // Warp the mirrored texture coordinates so a wide shot never reveals
  // straight reflection axes in the dust lane.
  tc += .21*(vec2(noise(tc*3.2+5.), noise(tc*2.7+13.))-.5);
  tc += vec2(sin(u_decade*1.7), cos(u_decade*3.2)) * (.96-crop) * .44;
  if (mod(u_decade, 2.) < .5) tc.x = 1. - tc.x;
  return textureLod(u_cloud, tc, .5 + 1.32*u_lens*u_amt).rgb;
}
vec3 orbit(vec2 screen, float t, float A) {
  vec3 ray = normalize(u_home * vec3((screen-u_gate.xy)/u_gate.z,-1.));
  vec3 w = ray*ray;
  w *= w;
  w /= w.x+w.y+w.z;
  vec3 dust = dustLane(ray.xy,A)*w.z + dustLane(ray.zy,A)*w.x + dustLane(ray.xz,A)*w.y;
  vec3 atmosphere = u_planet;
  vec3 col = mix(dust, dust.g * atmosphere, .62) * (1.10 + u_band.x*.33);
  col += texture(u_stars,gl_FragCoord.xy/u_res).rgb;
  // The original sun, moon and planet occupy fixed directions in the sky.
  if (ray.z >= -.05) return col;
  vec2 p = vec2(A*.5,.5) + ray.xy * (u_focal / -ray.z);
  vec2 sun = vec2(A * .81, .18);
  vec2 s = p - sun;
  float a = length(s);
  vec3 sunlight = mix(atmosphere, vec3(1.), .60);
  float exposure = .8 + u_band.y*.24;
  col += sunlight * exposure * (1.8*exp(-a*226.) + .45*exp(-a*46.) + .18*exp(-a*7.)
         + .23*exp(-abs(s.y)*540. - abs(s.x)*12.));
  // The saucer and the chrome cruiser pass ring systems. The ore hauler
  // skims a banded giant. Elsewhere a rocky moon catches the sun.
  bool rings = u_decade == 0. || u_decade == 4.;
  bool giant = u_decade == 2.;
  vec2 mc = vec2(A * (.16 + .034 * mod(u_decade, 4.)), .22);
  if (u_decade == 4.) mc.x = .36*A;
  if (giant) mc = vec2(.08*A, .11);
  float mr = giant ? .20 : rings ? .078 : .04 + .012*mod(u_decade, 5.);
  vec2 m = (p - mc) / mr;
  float md = length(m);
  if (md < 1.2) {
    vec3 normal = vec3(m, sqrt(max(0., 1.-md*md)));
    float light = max(0., dot(normal, normalize(vec3(sun-mc, giant || rings ? .18 : -.54))));
    float albedo = fbm(m*4. + u_decade);
    if (giant || rings) {
      float latitude = m.y + m.x*.21 + normal.z*.15 + .044*albedo;
      albedo = .33 * albedo + .67 * fbm(vec2(3. * m.x + t*.018, 17.*latitude));
    }
    vec3 stone = atmosphere * (.036 + light * (.12 + .68 * albedo));
    col = mix(col, stone, 1.-smoothstep(.97, 1.01, md));
    col += atmosphere * light * .18 * exp(-abs(1.-md)*38.);
  }
  if (rings && md < 2.6) {
    vec2 q = rot(u_decade == 0. ? .32 : -.28) * m;
    float r = length(q * vec2(1., 4.7));
    float cover = smoothstep(1.24,1.45,r) * (1.-smoothstep(2.32,2.47,r));
    cover *= smoothstep(.02,.065,abs(r-2.03)) * (.52+.48*noise(vec2(r*39., 2.)));
    cover *= max(smoothstep(.98,1.02,md), step(0., q.y));
    col = mix(col, sunlight * (.18 + .42*smoothstep(-1.9,.6,q.x)), cover);
  }
  // A much nearer limb, with a thin layer of scattering over cloud bands.
  float R = 1.45 + .27*mod(u_decade, 3.);
  float horizon = giant || rings ? 1.14 : u_decade == 8. ? .68 : .765;
  vec2 center = vec2(A*(.7 + .17*cos(u_decade*1.6)), R+horizon);
  vec2 d = p - center;
  float edge = length(d) - R;
  if (edge < .25) {
    float sunward = exp(-abs(p.x-sun.x)*1.7);
    float glow = .23 + .77*sunward;
    float z = sqrt(max(0., R*R-dot(d,d)));
    vec2 map = vec2(d.x + t*.005, z*1.5);
    float clouds = fbm(map*6. + fbm(map*3.));
    float cover = smoothstep(.32, .82, clouds);
    vec3 surface = atmosphere * (.02 + .31*cover*glow) * exp(min(0.,edge)*8.);
    if (u_decade == 8.) surface += vec3(.66,.78,.95) * cover * cover * glow * .58;
    col = mix(col, surface, 1.-smoothstep(-.002, .002, edge));
    col += atmosphere * glow * (exp(-abs(edge)*170.)*.72 + exp(-abs(edge)*21.)*.28)
         + sunlight * glow * .62 * exp(-abs(edge)*550.);
    if (u_decade == 1. || u_decade == 7.) {
      float arc = edge - .036 - .057*noise(vec2(3.2*d.x,t*.04));
      float veil = exp(-abs(arc)*(arc > 0. ? 19. : 76.));
      float curtain = noise(vec2(d.x*85. + p.y*15., t*.16));
      col += mix(u_tint[1], u_tint[0], smoothstep(0.,.06,arc)) * veil *
             (.2 + .8*curtain) * (.34 + .28*u_band.y) * (1.-smoothstep(.2,.25,edge));
    }
  }
  return col;
}
