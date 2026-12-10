precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D rawImage;

uniform float whitePoint;

vec3 tonemapReinhard(vec3 color) {
  float lumaIn = dot(color, vec3(0.2126, 0.7152, 0.0722));
  if (lumaIn <= 0.0) return vec3(0.0);

  float lumaOut = (lumaIn * (1.0 + (lumaIn / (whitePoint * whitePoint)))) / (1.0 + lumaIn);
  return color * (lumaOut / lumaIn);
}

void main() {
  vec4 value = texture2D(rawImage, vUv);
  vec3 color = value.rgb; // linear sRGB
  color = tonemapReinhard(color);

  float opacity = value.a;
  gl_FragColor = vec4(color, opacity);
}
