// Foreground dust volume, integrated from the focal plane towards the lens.
// The landmarks and hull bounds are in the same frame as the lamp shader.
uniform vec4 u_pose;       // centre in screen heights, scale of a plate unit, bank
uniform mat3 u_deck;       // projection of the playable side through the current turn
uniform vec4 u_bounds[3];  // section centres and half extents relative to centre
uniform vec3 u_light[3];
uniform vec3 u_power;
uniform float u_fog;
uniform mat3 u_view;
uniform vec3 u_gate, u_eye;
uniform float u_distance;
uniform highp sampler3D u_volume;

// A repeating 64-cell volume, sampled with trilinear filtering.
float cloud(vec3 p) { return texture(u_volume, p/64.).r; }

vec3 nebula(vec2 screen) {
  float cs = cos(u_pose.w), sn = sin(u_pose.w);
  // The side profile turns edge-on as the camera crosses the centreline.
  // Ease out that approximation through the crossing to avoid a flipped wake.
  float profile = smoothstep(0.,.32,abs(dot(u_view[0].xy,vec2(cs,sn))));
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
  mat3 world = transpose(u_view);
  vec3 sum = vec3(0);
  float transmission = 1.;
  for (int j = 0; j < 5; ++j) {
    float depth = float(j)/4.;
    float focus = 1. - depth;
    // The closer the slice, the larger its structures and the faster they cross
    // the film gate. Removing fine octaves approximates a widening blur circle.
    vec3 ray = world * vec3((screen + flow*u_pose.z*focus*profile - u_gate.xy)/u_gate.z, -1.);
    vec3 uv = (u_eye + ray * u_distance*(1. - .61*depth)) / 174.;
    vec2 curl = vec2(cloud(uv+7.1), cloud(uv*1.18+18.2));
    vec3 v = uv + .83*vec3(curl,0.);
    float body = .62*cloud(v) + .27*cloud(v*2.23) + .11*cloud(v*4.65);
    body += focus * (.14*(cloud(v*10.3) - .5) + .08*(cloud(v*24.1) - .5));
    float fog = smoothstep(.46,.78,body) * (.22 - .125*depth);
    fog *= mix(1., smoothstep(-26., 27., edge), focus*profile);
    float ridge = exp(-abs(edge-17.)*.056);
    vec3 scattering = mix(vec3(.16, .29, .42), vec3(.58,.71,.79), body);
    scattering *= .45 + .85*curl.x + ridge*.67*focus*profile;
    scattering += (bounce + aft * vec3(.23,.47,.85) * (.6 + u_power.z)) * focus*profile;
    sum += transmission * scattering * fog;
    transmission *= 1. - fog;
  }
  return sum;
}
