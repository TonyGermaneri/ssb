#version 300 es
layout(location=0) in vec3 xyz;
uniform mat3 rotation;
uniform vec4 body; // screen centre and radius in screen heights, depth order
uniform float aspect;
out vec3 stone;

void main() {
  stone = xyz / 16384.;
  vec3 p = rotation * stone;
  float w = 1. - .07 * p.z;
  vec2 center = vec2(2.*body.x/aspect - 1., 1. - 2.*body.y);
  vec2 offset = 2.*body.z * vec2(p.x/aspect, p.y);
  gl_Position = vec4(center*w + offset, body.w*w - p.z*.06, w);
}
