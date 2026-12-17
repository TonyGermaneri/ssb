#version 300 es
uniform vec4 frame;
uniform float distanceToShip;
uniform vec3 lamp[9];
uniform vec4 nozzle[4];
uniform vec3 axis[4];
flat out int index;
out vec2 pos;
out vec2 corner;
out vec2 plumeUV;

void main() {
  index = gl_InstanceID;
  corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  float depth;
  plumeUV = vec2(0.);
  if (index < 9) {
    vec3 light = lamp[index];
    pos = light.xy + (corner - .5) * vec2(240.,100.);
    depth = light.z + 8.;
  } else {
    int i = index - 9;
    vec4 engine = nozzle[i];
    vec2 dir = axis[i].xy;
    float facing = axis[i].z;
    float projected = sqrt(max(0., 1. - facing*facing));
    plumeUV = vec2(corner.x * (3.5 + 8.5*projected) - 1.75, (corner.y - .5)*4.);
    pos = engine.xy + (dir*plumeUV.x + vec2(dir.y,-dir.x)*plumeUV.y) * engine.z;
    // Keep the light anchored to the aperture as the camera crosses the
    // thrust axis. Far-side jets disappear behind the hull.
    depth = engine.w + 4. + facing * plumeUV.x * engine.z / max(.4, projected);
  }
  vec2 clip = ((pos - frame.xy) * 2. / frame.zw - 1.) * vec2(1., -1.);
  gl_Position = vec4(clip, -2. * depth / (distanceToShip - depth), 1.);
}
