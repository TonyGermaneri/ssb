#version 300 es
layout(location=0) in vec3 xyz;
uniform mat3 rotation;
uniform mat3 view;
uniform vec4 body; // world position relative to the ship, radius in metres
uniform vec3 gate;
uniform float aspect, distanceToShip;
out vec3 stone;

void main() {
  stone = xyz / 16384.;
  vec3 p = view * (body.xyz + rotation * stone * body.w);
  float w = distanceToShip - p.z;
  vec2 pos = gate.xy + gate.z * p.xy / w;
  vec2 clip = vec2(2.*pos.x/aspect - 1., 1. - 2.*pos.y);
  gl_Position = vec4(clip*w, -.32*p.z, w);
}
