#version 300 es
layout(location=0) in vec3 xyz;
layout(location=1) in float pigment;
layout(location=2) in float part;
uniform vec4 selection; // part ID, extra exposure, mechanical travel in view space
uniform mat3 view;
uniform vec3 projection;
uniform vec4 frame;
uniform float distanceToShip;
out vec3 ship;
out vec3 paint;
flat out float lift;

void main() {
  ship = xyz / 64.;
  int rgb = int(pigment);
  paint = vec3(rgb >> 10, (rgb >> 5) & 31, rgb & 31) / 31.;
  vec3 p = view * ship;
  // Keep 'ship' in bind pose so the photographed paint travels with the cargo.
  bool selected = part == selection.x;
  lift = selected ? selection.y : 0.;
  if (selected) p.xy += selection.zw;
  float w = distanceToShip - p.z;
  vec2 pos = projection.xy + p.xy * projection.z / w;
  vec2 clip = ((pos - frame.xy) * 2. / frame.zw - 1.) * vec2(1., -1.);
  gl_Position = vec4(clip * w, -2. * p.z, w);
}
