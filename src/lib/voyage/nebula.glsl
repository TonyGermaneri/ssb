// Foreground dust volume, integrated from the focal plane towards the lens.
// The landmarks and hull bounds are in the same frame as the lamp shader.
uniform vec4 u_pose;       // centre in screen heights, scale of a plate unit, bank
uniform mat3 u_deck;       // projection of the playable side through the current turn
uniform vec4 u_bounds[3];  // section centres and half extents relative to centre
uniform vec3 u_light[3];
uniform vec3 u_power;
uniform float u_fog;
uniform float u_lens;

vec3 nebula(vec2 screen) {
  float cs = cos(u_pose.w), sn = sin(u_pose.w);
  vec2 local = mat2(cs, -sn, sn, cs) * (screen - u_pose.xy) / u_pose.z;
  local = (inverse(u_deck) * vec3(local, 1.)).xy;
  float edge = 1.e4;
  vec3 bounce = vec3(0);
  vec2 pressure = vec2(0);
  for (int i = 0; i < 3; i++) {
    vec4 box = u_bounds[i];
    vec2 d = local - box.xy;
    // Rounded section envelope rather than one ellipse around all three decks.
    vec2 q = abs(d) - box.zw + 28.;
    edge = min(edge, length(max(q, 0.)) + min(max(q.x, q.y), 0.) - 28.);
    float spread = 1. / (1. + dot(d,d)*.00016);
    bounce += u_light[i] * (.12 + u_power[i]*1.35) * spread;
    pressure -= d * spread * u_power[i] * .44;
  }
  float side = local.y - u_bounds[2].y;
  float split = exp(-max(0.,edge)*.019);
  float aft = smoothstep(180., 385., -local.x) * exp(-abs(side)*.009);
  float wake = sin(local.x*.038 + u_time*4.3 + side*.016) * aft * (.52 + u_power.z);
  // The bow splits the flow, the jets entrain it into vortices downwind.
  vec2 flow = vec2(14.*split + aft*31., (1.-2.*smoothstep(-28.,28.,side))*split*32. + wake*30.);
  flow = mat2(cs, sn, -sn, cs) * mat2(u_deck) * (flow + pressure);
  vec2 view = (screen - vec2(.5*u_res.x/u_res.y, .5)) / u_lens;
  vec3 sum = vec3(0);
  float transmission = 1.;
  for (int j = 0; j < 5; ++j) {
    float depth = float(j)/4.;
    float focus = 1. - depth;
    // The closer the slice, the larger its structures and the faster they cross
    // the film gate. Removing fine octaves approximates a widening blur circle.
    vec2 uv = (view + flow*u_pose.z*focus/u_lens) * (3.25 - 1.55*depth);
    uv += vec2(u_time*(.14 + depth*.22), 9.47*depth + .03*u_time);
    vec2 curl = vec2(noise(uv+7.1), noise(uv*1.18+18.2));
    vec2 v = uv + .83*curl;
    float body = .62*noise(v) + .27*noise(v*2.23) + .11*noise(v*4.65);
    body += focus * (.14*(noise(v*10.3) - .5) + .08*(noise(v*24.1) - .5));
    float fog = smoothstep(.46,.78,body) * (.22 - .125*depth);
    fog *= mix(1., smoothstep(-26., 27., edge), focus);
    float ridge = exp(-abs(edge-17.)*.056);
    vec3 scattering = mix(vec3(.16, .29, .42), vec3(.58,.71,.79), body);
    scattering *= .45 + .85*curl.x + ridge*.67*focus;
    scattering += (bounce + aft * vec3(.23,.47,.85) * (.6 + u_power.z)) * focus;
    sum += transmission * scattering * fog;
    transmission *= 1. - fog;
  }
  return sum;
}

// Defocused dust close to the lens. Rounded aperture disks with a thin bright lip.
float bokeh(vec2 p) {
  vec2 q = p * 4.3 + vec2(u_time*.49, u_time*.021);
  vec2 id = floor(q);
  float h = hash12(id+11.);
  if (h < .82) return 0.;
  vec2 v = fract(q) - .5 + vec2(hash12(id), hash12(id+4.))*.52 - .26;
  float r = length(v*vec2(1.24,1.)) / (.043 + .169*hash12(id+12.));
  return (.42*(1.-smoothstep(.7,1.2,r)) + .23*exp(-14.*abs(r-.86))) * (h-.82);
}
