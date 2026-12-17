// Shared by the reflective hull and the depth-tested light sprites.
uniform vec3 tint[3];
uniform vec3 lamp[9];
uniform vec4 bands[3]; // low, middle, high, attack
uniform vec3 level;
uniform vec3 beam;
uniform float time;
uniform float fx;
out vec4 outColor;

vec3 intensity(int i) {
  vec4 b = bands[i];
  float activity = .45*level[i] + .55*b.y;
  float strobe = pow(max(0., sin(time*3.3 + float(i)*2.1)),16.);
  return vec3(.14 + .24*strobe + .93*b.z + .64*b.w + beam[i],
              .11 + .92*activity + .52*b.w,
              .075 + .97*b.x + .45*b.w);
}
