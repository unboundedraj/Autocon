// Core pipeline passes. All coordinates are GL-up (y = 0 at the bottom).

export const MAX_WARPS = 10;

export const COMMON = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec2 u_res;
uniform float u_time;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;

// Maps output uv → camera texture uv (cover-crop + optional mirror).
export const CAMERA_MAP = /* glsl */ `
uniform vec4 u_crop;   // x, y offset and w, h size of the visible window, normalised to the camera frame
uniform float u_mirror;
vec2 camUv(vec2 uv) {
  vec2 t = u_crop.xy + uv * u_crop.zw;
  if (u_mirror > 0.5) t.x = 1.0 - t.x;
  return t;
}
`;

/** Pass 1: camera frame → cropped, mirrored, face-warped. */
export const SOURCE_FS = COMMON + CAMERA_MAP + /* glsl */ `
uniform sampler2D u_video;
uniform vec4 u_warp[${MAX_WARPS}];    // centre.xy (px), radius (px), strength
uniform vec4 u_warpDir[${MAX_WARPS}]; // dir.xy, type (0 = scale, 1 = shift), unused
uniform int u_warpCount;

void main() {
  vec2 p = vUv * u_res;
  for (int i = 0; i < ${MAX_WARPS}; i++) {
    if (i >= u_warpCount) break;
    vec4 w = u_warp[i];
    vec4 d = u_warpDir[i];
    vec2 dp = p - w.xy;
    float t = length(dp) / w.z;
    if (t >= 1.0) continue;
    float f = 1.0 - t * t;
    f *= f;
    if (d.z < 0.5) {
      p = w.xy + dp * (1.0 - w.w * f);      // >0 magnifies, <0 shrinks
    } else {
      p -= d.xy * w.w * f * w.z;            // pushes content along dir
    }
  }
  vec2 uv = clamp(p / u_res, 0.0, 1.0);
  outColor = vec4(texture(u_video, camUv(uv)).rgb, 1.0);
}`;

/** Edge-preserving skin smoothing, limited to the face mask. */
export const BEAUTY_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
uniform sampler2D u_mask;
uniform float u_strength;
uniform float u_radius;

void main() {
  vec3 c = texture(u_src, vUv).rgb;
  float m = texture(u_mask, vUv).r * u_strength;
  if (m < 0.01) { outColor = vec4(c, 1.0); return; }
  vec2 px = 1.0 / u_res;
  vec3 sum = c;
  float wsum = 1.0;
  for (int ring = 1; ring <= 3; ring++) {
    float r = u_radius * float(ring) / 3.0;
    for (int k = 0; k < 8; k++) {
      float a = 6.2831853 * (float(k) + 0.5 * float(ring)) / 8.0;
      vec3 s = texture(u_src, vUv + vec2(cos(a), sin(a)) * r * px).rgb;
      float diff = length(s - c);
      float w = exp(-diff * diff * 60.0);
      sum += s * w;
      wsum += w;
    }
  }
  vec3 smoothC = sum / wsum;
  // Light glow: lift midtones a touch inside the face.
  smoothC = mix(smoothC, smoothC * 1.06 + 0.015, 0.6);
  outColor = vec4(mix(c, smoothC, m), 1.0);
}`;

/** Separable 9-tap gaussian. */
export const BLUR_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
uniform vec2 u_dir;
void main() {
  vec3 c = texture(u_src, vUv).rgb * 0.2270270270;
  c += texture(u_src, vUv + u_dir * 1.3846153846).rgb * 0.3162162162;
  c += texture(u_src, vUv - u_dir * 1.3846153846).rgb * 0.3162162162;
  c += texture(u_src, vUv + u_dir * 3.2307692308).rgb * 0.0702702703;
  c += texture(u_src, vUv - u_dir * 3.2307692308).rgb * 0.0702702703;
  outColor = vec4(c, 1.0);
}`;

/** Composite the 3D/face-paint layer (premultiplied, rendered unmirrored) over the frame. */
export const OVERLAY_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
uniform sampler2D u_overlay;
uniform float u_mirror;
void main() {
  vec3 c = texture(u_src, vUv).rgb;
  vec2 o = vUv;
  if (u_mirror > 0.5) o.x = 1.0 - o.x;
  vec4 ov = texture(u_overlay, o);
  outColor = vec4(c * (1.0 - ov.a) + ov.rgb, 1.0);
}`;

/** Premultiplied effect layer composited behind the person (uses the segmentation mask). */
export const BEHIND_FS = COMMON + CAMERA_MAP + /* glsl */ `
uniform sampler2D u_src;
uniform sampler2D u_overlay;
uniform sampler2D u_mask;
uniform float u_hasMask;
void main() {
  vec3 c = texture(u_src, vUv).rgb;
  vec4 ov = texture(u_overlay, vUv);
  float person = u_hasMask > 0.5 ? smoothstep(0.3, 0.75, texture(u_mask, camUv(vUv)).r) : 0.0;
  float k = 1.0 - person;
  outColor = vec4(c * (1.0 - ov.a * k) + ov.rgb * k, 1.0);
}`;

/** Privacy shield: coarse pixelation + dimming of the whole frame. */
export const PRIVACY_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
void main() {
  float cell = u_res.y / 16.0;
  vec2 q = (floor(vUv * u_res / cell) + 0.5) * cell / u_res;
  vec3 c = texture(u_src, q).rgb;
  outColor = vec4(mix(vec3(luma(c)), c, 0.4) * 0.55, 1.0);
}`;

/** Pixelate inside the (feathered, inflated) face mask. */
export const MOSAIC_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
uniform sampler2D u_mask;
uniform float u_cell;
void main() {
  vec3 c = texture(u_src, vUv).rgb;
  float m = texture(u_mask, vUv).r;
  if (m > 0.01) {
    vec2 q = (floor(vUv * u_res / u_cell) + 0.5) * u_cell / u_res;
    c = mix(c, texture(u_src, q).rgb, smoothstep(0.01, 0.25, m));
  }
  outColor = vec4(c, 1.0);
}`;

export const COPY_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
void main() { outColor = vec4(texture(u_src, vUv).rgb, 1.0); }`;

/** Person segmentation compositing. */
export const BACKGROUND_FS = COMMON + CAMERA_MAP + /* glsl */ `
uniform sampler2D u_src;
uniform sampler2D u_blur;
uniform sampler2D u_mask;
uniform sampler2D u_bg;
uniform vec4 u_bgCover; // scale.xy, offset.xy for cover-fitting the background image
uniform int u_mode;     // 1 blur, 2 colour pop, 3 procedural, 4 image, 5 aura
uniform int u_style;    // procedural style id

float personAt(vec2 uv) {
  return smoothstep(0.3, 0.75, texture(u_mask, camUv(uv)).r);
}

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

vec3 procedural(vec2 uv) {
  float aspect = u_res.x / u_res.y;
  vec2 q = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  if (u_style == 0) { // Studio: soft warm sweep
    float g = smoothstep(1.1, 0.0, length(q + vec2(0.0, 0.25)));
    return mix(vec3(0.80, 0.77, 0.73), vec3(0.98, 0.96, 0.92), g);
  }
  if (u_style == 1) { // Sunset
    vec3 top = vec3(0.30, 0.20, 0.55), mid = vec3(0.98, 0.45, 0.35), low = vec3(1.0, 0.80, 0.40);
    vec3 c = mix(low, mid, smoothstep(0.0, 0.45, uv.y));
    c = mix(c, top, smoothstep(0.45, 1.0, uv.y));
    float sun = smoothstep(0.16, 0.15, length(q - vec2(0.0, -0.12)));
    return mix(c, vec3(1.0, 0.92, 0.6), sun * step(-0.2, q.y));
  }
  if (u_style == 2) { // Comic burst: rays + halftone in theme colours
    float a = atan(q.y, q.x);
    float rays = step(0.5, fract(a * 12.0 / 6.2831853 + u_time * 0.05));
    vec3 c = mix(vec3(0.231, 0.510, 0.965), vec3(0.98, 0.80, 0.20), rays);
    vec2 cell = fract(gl_FragCoord.xy / 14.0) - 0.5;
    float dotR = 0.18 + 0.25 * length(q);
    float d = smoothstep(dotR, dotR - 0.05, length(cell));
    return mix(c, vec3(0.067, 0.094, 0.153), d * 0.35);
  }
  if (u_style == 3) { // Deep space
    vec3 c = mix(vec3(0.02, 0.02, 0.08), vec3(0.20, 0.05, 0.30), smoothstep(0.9, 0.0, length(q - vec2(0.3, 0.2))));
    c += vec3(0.05, 0.15, 0.35) * smoothstep(0.8, 0.0, length(q + vec2(0.4, 0.1)));
    vec2 g = floor(gl_FragCoord.xy / 3.0);
    float star = step(0.996, hash(g));
    float tw = 0.6 + 0.4 * sin(u_time * 3.0 + hash(g + 7.0) * 40.0);
    return c + star * tw;
  }
  if (u_style == 4) { // Synth grid
    vec3 sky = mix(vec3(0.95, 0.30, 0.55), vec3(0.12, 0.04, 0.25), smoothstep(0.45, 1.0, uv.y));
    float sun = smoothstep(0.205, 0.2, length(q - vec2(0.0, 0.05)));
    float bands = step(0.0, sin((uv.y) * 90.0)) + step(0.62, uv.y);
    sky = mix(sky, mix(vec3(1.0, 0.85, 0.3), vec3(1.0, 0.35, 0.55), 0.55 - q.y * 1.5), sun * min(bands, 1.0));
    if (uv.y < 0.45) {
      float z = 0.45 / max(0.45 - uv.y, 0.002);
      vec2 grid = vec2(q.x * z, z + u_time * 0.8);
      vec2 gd = abs(fract(grid) - 0.5);
      float line = smoothstep(0.03 * z, 0.0, min(gd.x, gd.y));
      vec3 floorC = vec3(0.08, 0.02, 0.15);
      return mix(floorC, vec3(0.2, 0.9, 1.0), clamp(line, 0.0, 1.0) * smoothstep(0.0, 0.3, uv.y + 0.1));
    }
    return sky;
  }
  // 5: Candy gradient, slowly shifting hue
  float h = fract(uv.x * 0.3 + uv.y * 0.4 + u_time * 0.03);
  return hsv2rgb(vec3(h, 0.45, 1.0));
}

void main() {
  vec3 c = texture(u_src, vUv).rgb;
  float m = personAt(vUv);
  vec3 bg;
  if (u_mode == 1) {
    bg = texture(u_blur, vUv).rgb;
  } else if (u_mode == 2) {
    bg = vec3(luma(c)) * 0.95;
  } else if (u_mode == 3) {
    bg = procedural(vUv);
  } else if (u_mode == 4) {
    bg = texture(u_bg, vUv * u_bgCover.xy + u_bgCover.zw).rgb;
  } else {
    // Aura: dark room with a glowing rim hugging the person.
    vec2 px = 1.0 / u_res;
    float halo = 0.0;
    for (int k = 0; k < 12; k++) {
      float a = 6.2831853 * float(k) / 12.0;
      halo += personAt(vUv + vec2(cos(a), sin(a)) * px * 26.0);
    }
    halo = clamp(halo / 12.0 - m, 0.0, 1.0) * 2.5;
    vec3 glow = hsv2rgb(vec3(fract(vUv.y * 0.6 + u_time * 0.15), 0.85, 1.0));
    bg = c * 0.18 + glow * halo;
  }
  outColor = vec4(mix(bg, c, m), 1.0);
}`;
