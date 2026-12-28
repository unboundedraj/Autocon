// Colour & style filters. Each one is a GLSL `vec3 effect(vec2 uv)` that reads
// the composited frame through `tex(uv)`. Adjustable filters blend with the
// original by `u_intensity`; geometric ones (pixel, kaleido…) render as-is.

export type Filter = {
  id: string;
  name: string;
  /** CSS background for the carousel chip. */
  swatch: string;
  adjustable: boolean;
  glsl: string;
};

const PRELUDE = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D u_src;
uniform vec2 u_res;
uniform float u_time;
uniform float u_intensity;
uniform vec2 u_shake; // screen-shake offset from gesture effects; zero otherwise

vec3 tex(vec2 uv) { return texture(u_src, clamp(uv + u_shake, 0.0, 1.0)).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 contrast(vec3 c, float k) { return (c - 0.5) * k + 0.5; }
vec3 saturate3(vec3 c, float k) { return mix(vec3(luma(c)), c, k); }
float vignette(vec2 uv, float amt) {
  vec2 q = uv - 0.5; q.x *= u_res.x / u_res.y;
  return 1.0 - amt * smoothstep(0.35, 0.95, length(q));
}
float grain(vec2 uv, float t) { return hash(uv * u_res + fract(t) * 97.0) - 0.5; }
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
float sobel(vec2 uv, float s) {
  vec2 px = s / u_res;
  float tl = luma(tex(uv + px * vec2(-1, 1))), t = luma(tex(uv + px * vec2(0, 1))), tr = luma(tex(uv + px * vec2(1, 1)));
  float l = luma(tex(uv + px * vec2(-1, 0))), r = luma(tex(uv + px * vec2(1, 0)));
  float bl = luma(tex(uv + px * vec2(-1, -1))), b = luma(tex(uv + px * vec2(0, -1))), br = luma(tex(uv + px * vec2(1, -1)));
  float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  float gy = -bl - 2.0 * b - br + tl + 2.0 * t + tr;
  return length(vec2(gx, gy));
}
vec3 gradientMap(float x, vec3 a, vec3 b) { return mix(a, b, smoothstep(0.0, 1.0, x)); }
`;

const MAIN = /* glsl */ `
void main() {
  vec3 base = tex(vUv);
  vec3 e = clamp(effect(vUv), 0.0, 1.0);
  outColor = vec4(mix(base, e, u_intensity), 1.0);
}`;

export const buildFilterShader = (f: Filter) => PRELUDE + f.glsl + MAIN;

const f = (id: string, name: string, swatch: string, glsl: string, adjustable = true): Filter => ({
  id, name, swatch, glsl, adjustable,
});

export const FILTERS: Filter[] = [
  f("none", "Original", "linear-gradient(135deg,#e5e7eb,#9ca3af)", `vec3 effect(vec2 uv) { return tex(uv); }`),

  f("punch", "Punch", "linear-gradient(135deg,#f43f5e,#3b82f6)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  c = saturate3(contrast(c, 1.12), 1.45);
  return c * vignette(uv, 0.15);
}`),

  f("golden", "Golden Hour", "linear-gradient(135deg,#fbbf24,#f97316)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  c = c * vec3(1.10, 1.0, 0.82) + vec3(0.05, 0.025, 0.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.35);
  float glow = smoothstep(0.9, 0.0, length(uv - vec2(0.85, 0.9)));
  return c + vec3(0.18, 0.10, 0.02) * glow;
}`),

  f("arctic", "Arctic", "linear-gradient(135deg,#a5f3fc,#3b82f6)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  c = c * vec3(0.88, 1.0, 1.15) + vec3(0.0, 0.02, 0.05);
  return saturate3(contrast(c, 1.05), 0.85);
}`),

  f("noir", "Noir", "linear-gradient(135deg,#111827,#f9fafb)", `
vec3 effect(vec2 uv) {
  float l = luma(tex(uv));
  l = smoothstep(0.08, 0.92, l);
  l = l * vignette(uv, 0.45) + grain(uv, u_time) * 0.06;
  return vec3(l);
}`),

  f("oldtimey", "Old Timey", "linear-gradient(135deg,#d6b48a,#6b4f2a)", `
vec3 effect(vec2 uv) {
  float l = luma(tex(uv));
  vec3 c = vec3(l) * vec3(1.07, 0.88, 0.68) + vec3(0.06, 0.03, 0.0);
  float scratch = step(0.997, hash(vec2(floor(uv.x * 400.0), floor(u_time * 12.0))));
  c += scratch * 0.25;
  float flicker = 1.0 + (hash(vec2(floor(u_time * 14.0))) - 0.5) * 0.06;
  return c * vignette(uv, 0.6) * flicker + grain(uv, u_time) * 0.08;
}`),

  f("film35", "35mm", "linear-gradient(135deg,#fde68a,#0f766e)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  c = mix(vec3(0.07, 0.06, 0.08), vec3(0.97, 0.95, 0.9), c); // lifted blacks, soft whites
  c.r = smoothstep(-0.05, 1.0, c.r);
  c.b = c.b * 0.92 + 0.04;
  float hl = smoothstep(0.75, 1.0, luma(c));
  c += vec3(0.08, 0.02, 0.0) * hl; // halation warmth
  return c * vignette(uv, 0.3) + grain(uv, u_time) * 0.05;
}`),

  f("matte", "Matte", "linear-gradient(135deg,#e7e5e4,#78716c)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  c = mix(vec3(0.12), vec3(0.9), c);
  return saturate3(c, 0.75);
}`),

  f("blockbuster", "Blockbuster", "linear-gradient(135deg,#0e7490,#fb923c)", `
vec3 effect(vec2 uv) {
  vec3 c = contrast(tex(uv), 1.1);
  float l = luma(c);
  vec3 shadows = vec3(0.0, 0.45, 0.55), highs = vec3(1.0, 0.62, 0.35);
  vec3 tone = mix(shadows, highs, smoothstep(0.15, 0.85, l));
  c = mix(c, tone * (l * 1.4), 0.35);
  float bars = step(0.11, uv.y) * step(uv.y, 0.89);
  return c * vignette(uv, 0.25) * bars;
}`),

  f("dreamy", "Dreamy", "linear-gradient(135deg,#fbcfe8,#c4b5fd)", `
vec3 effect(vec2 uv) {
  vec3 sum = vec3(0.0);
  float n = 0.0;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996;
    float r = sqrt(float(i) / 16.0) * 14.0;
    sum += tex(uv + vec2(cos(a), sin(a)) * r / u_res);
    n += 1.0;
  }
  vec3 blur = sum / n;
  vec3 c = tex(uv);
  c = 1.0 - (1.0 - c) * (1.0 - blur * 0.6); // screen blend glow
  c = mix(c, vec3(1.0, 0.85, 0.95), 0.12);
  return saturate3(c, 0.9);
}`),

  f("neon", "Neon Nights", "linear-gradient(135deg,#ec4899,#06b6d4)", `
vec3 effect(vec2 uv) {
  vec3 c = contrast(tex(uv), 1.2);
  float l = luma(c);
  vec3 tone = mix(vec3(0.2, 0.0, 0.45), vec3(0.0, 0.95, 1.0), l);
  tone = mix(tone, vec3(1.0, 0.2, 0.7), smoothstep(0.55, 0.9, l));
  return mix(c, tone, 0.65) * vignette(uv, 0.35);
}`),

  f("vhs", "VHS", "linear-gradient(135deg,#1e3a8a,#be123c)", `
vec3 effect(vec2 uv) {
  float band = smoothstep(0.02, 0.0, abs(fract(uv.y * 0.5 - u_time * 0.15) - 0.5) - 0.01);
  float jitter = (hash(vec2(floor(uv.y * 240.0), floor(u_time * 30.0))) - 0.5) * 0.004 + band * 0.02;
  vec2 u = uv + vec2(jitter, 0.0);
  float shift = 3.0 / u_res.x;
  vec3 c = vec3(tex(u + vec2(shift, 0.0)).r, tex(u).g, tex(u - vec2(shift, 0.0)).b);
  c = saturate3(c, 0.8) * vec3(1.0, 0.97, 1.05);
  c *= 0.92 + 0.08 * sin(uv.y * u_res.y * 1.5);
  c += grain(uv, u_time) * 0.09 + band * 0.12;
  return c * vignette(uv, 0.3);
}`),

  f("glitch", "Glitch", "linear-gradient(135deg,#22d3ee,#a21caf)", `
vec3 effect(vec2 uv) {
  float t = floor(u_time * 8.0);
  float row = floor(uv.y * 24.0);
  float hit = step(0.82, hash(vec2(row, t)));
  float off = (hash(vec2(row * 1.7, t + 3.0)) - 0.5) * 0.12 * hit;
  vec2 u = uv + vec2(off, 0.0);
  float split = (0.004 + 0.02 * hit);
  vec3 c = vec3(tex(u + vec2(split, 0.0)).r, tex(u).g, tex(u - vec2(split, 0.0)).b);
  vec2 blk = floor(uv * vec2(16.0, 9.0));
  float inv = step(0.985, hash(blk + t));
  c = mix(c, 1.0 - c, inv);
  return c;
}`, false),

  f("8bit", "8-Bit", "linear-gradient(135deg,#16a34a,#facc15)", `
vec3 effect(vec2 uv) {
  float cells = 96.0;
  vec2 grid = vec2(cells, cells * u_res.y / u_res.x);
  vec2 q = (floor(uv * grid) + 0.5) / grid;
  vec3 c = tex(q);
  // 3-3-2 bit palette with ordered dithering
  vec2 pp = floor(uv * grid);
  float d = mod(pp.x + pp.y * 2.0, 4.0) / 4.0 - 0.375;
  c += d * 0.12;
  c = floor(c * vec3(7.0, 7.0, 3.0) + 0.5) / vec3(7.0, 7.0, 3.0);
  return c;
}`, false),

  f("comic", "Comic", "linear-gradient(135deg,#3b82f6,#facc15)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  c = saturate3(c, 1.5);
  c = floor(c * 4.0 + 0.5) / 4.0;
  float l = luma(tex(uv));
  vec2 cell = fract(gl_FragCoord.xy / 7.0) - 0.5;
  float dotR = (1.0 - l) * 0.55;
  float dots = smoothstep(dotR, dotR - 0.08, length(cell));
  c = mix(c, c * 0.55, dots * 0.6);
  float ink = smoothstep(0.35, 0.6, sobel(uv, 1.5));
  return mix(c, vec3(0.067, 0.094, 0.153), ink);
}`, false),

  f("sketch", "Sketch", "linear-gradient(135deg,#f5f5f4,#57534e)", `
vec3 effect(vec2 uv) {
  float e = sobel(uv, 1.2);
  float l = luma(tex(uv));
  float hatch = 1.0;
  vec2 p = gl_FragCoord.xy;
  if (l < 0.55) hatch -= 0.25 * step(0.5, fract((p.x + p.y) / 6.0));
  if (l < 0.3)  hatch -= 0.25 * step(0.5, fract((p.x - p.y) / 6.0));
  float pencil = (1.0 - smoothstep(0.08, 0.5, e)) * hatch;
  float paper = 0.96 + grain(uv, 0.0) * 0.04;
  return vec3(pencil * paper) * vec3(1.0, 0.98, 0.94);
}`, false),

  f("thermal", "Thermal", "linear-gradient(135deg,#1e1b4b,#ef4444,#fde047)", `
vec3 effect(vec2 uv) {
  float l = luma(tex(uv));
  vec3 c = vec3(0.05, 0.0, 0.25);
  c = mix(c, vec3(0.45, 0.0, 0.65), smoothstep(0.0, 0.25, l));
  c = mix(c, vec3(0.95, 0.1, 0.25), smoothstep(0.25, 0.5, l));
  c = mix(c, vec3(1.0, 0.65, 0.0), smoothstep(0.5, 0.75, l));
  c = mix(c, vec3(1.0, 1.0, 0.75), smoothstep(0.75, 1.0, l));
  return c;
}`, false),

  f("nightvision", "Night Vision", "linear-gradient(135deg,#052e16,#4ade80)", `
vec3 effect(vec2 uv) {
  float l = luma(tex(uv));
  l = pow(l, 0.7) * 1.3 + grain(uv, u_time) * 0.18;
  float scan = 0.9 + 0.1 * sin(uv.y * u_res.y * 0.8 + u_time * 10.0);
  vec2 q = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float scope = smoothstep(0.62, 0.55, length(q));
  return vec3(0.15, 1.0, 0.3) * l * scan * scope;
}`, false),

  f("xray", "X-Ray", "linear-gradient(135deg,#0c4a6e,#e0f2fe)", `
vec3 effect(vec2 uv) {
  float l = 1.0 - luma(tex(uv));
  l = smoothstep(0.15, 0.95, l);
  float e = sobel(uv, 1.0);
  return vec3(0.75, 0.9, 1.0) * (l * 0.85 + e * 0.6);
}`, false),

  f("duotone", "Duotone", "linear-gradient(135deg,#3b82f6,#fde047)", `
vec3 effect(vec2 uv) {
  float l = smoothstep(0.05, 0.95, luma(tex(uv)));
  return gradientMap(l, vec3(0.09, 0.15, 0.55), vec3(1.0, 0.86, 0.3));
}`),

  f("popart", "Pop Art", "conic-gradient(#ec4899 0 25%,#facc15 0 50%,#3b82f6 0 75%,#22c55e 0)", `
vec3 effect(vec2 uv) {
  vec2 cell = floor(uv * 2.0);
  vec2 local = fract(uv * 2.0);
  float l = smoothstep(0.25, 0.7, luma(tex(local)));
  l = floor(l * 3.0 + 0.5) / 3.0;
  int k = int(cell.x + cell.y * 2.0);
  vec3 a = k == 0 ? vec3(0.95, 0.2, 0.55) : k == 1 ? vec3(0.1, 0.3, 0.9) : k == 2 ? vec3(0.1, 0.75, 0.4) : vec3(0.98, 0.55, 0.1);
  vec3 b = k == 0 ? vec3(1.0, 0.92, 0.2) : k == 1 ? vec3(1.0, 0.6, 0.8) : k == 2 ? vec3(1.0, 0.95, 0.85) : vec3(0.4, 0.95, 1.0);
  vec3 c = mix(a, b, l);
  vec2 edge = min(local, 1.0 - local) * u_res / 2.0;
  return mix(vec3(0.067, 0.094, 0.153), c, step(3.0, min(edge.x, edge.y)));
}`, false),

  f("kaleido", "Kaleido", "conic-gradient(#8b5cf6,#22d3ee,#f472b6,#8b5cf6)", `
vec3 effect(vec2 uv) {
  vec2 q = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float r = length(q);
  float a = atan(q.y, q.x) + u_time * 0.1;
  float seg = 6.2831853 / 8.0;
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 p = vec2(cos(a), sin(a)) * r;
  p.x /= u_res.x / u_res.y;
  return tex(p + 0.5);
}`, false),

  f("mirror", "Mirror World", "linear-gradient(90deg,#f472b6 50%,#60a5fa 50%)", `
vec3 effect(vec2 uv) {
  vec2 u = uv;
  u.x = u.x > 0.5 ? 1.0 - u.x : u.x;
  return tex(u);
}`, false),

  f("fisheye", "Fisheye", "radial-gradient(circle,#fef3c7,#0ea5e9)", `
vec3 effect(vec2 uv) {
  vec2 q = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float r = length(q);
  float k = 1.0 + 1.6 * r * r;
  vec2 p = q / k;
  p.x /= u_res.x / u_res.y;
  vec3 c = tex(p + 0.5);
  return c * smoothstep(0.85, 0.6, r);
}`, false),

  f("infrared", "Infrared", "linear-gradient(135deg,#f9a8d4,#e11d48)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  return vec3(c.g * 1.1, c.r * 0.7 + 0.1, c.b * 0.9 + 0.1 * c.g);
}`),

  f("lofi", "Lo-Fi", "linear-gradient(135deg,#a3a3a3,#ca8a04)", `
vec3 effect(vec2 uv) {
  vec2 px = 1.5 / u_res;
  vec3 c = vec3(tex(uv + px).r, tex(uv).g, tex(uv - px).b);
  c = contrast(saturate3(c, 0.65), 1.25) * vec3(1.03, 1.0, 0.9);
  return c * vignette(uv, 0.5) + grain(uv, u_time) * 0.07;
}`),

  f("poster", "Poster", "linear-gradient(135deg,#dc2626,#1d4ed8)", `
vec3 effect(vec2 uv) {
  vec3 c = saturate3(tex(uv), 1.3);
  return floor(c * 3.0 + 0.5) / 3.0;
}`),

  f("prism", "Prism", "linear-gradient(90deg,#ef4444,#f59e0b,#22c55e,#3b82f6,#a855f7)", `
vec3 effect(vec2 uv) {
  vec3 hsv = rgb2hsv(tex(uv));
  hsv.x = fract(hsv.x + uv.y * 0.35 + u_time * 0.12);
  hsv.y = max(hsv.y, 0.55);
  return hsv2rgb(hsv);
}`),

  f("underwater", "Underwater", "linear-gradient(135deg,#0891b2,#164e63)", `
vec3 effect(vec2 uv) {
  vec2 w = vec2(sin(uv.y * 18.0 + u_time * 2.0), cos(uv.x * 14.0 + u_time * 1.7)) * 0.006;
  vec3 c = tex(uv + w);
  c = c * vec3(0.55, 0.9, 1.05) + vec3(0.0, 0.05, 0.12);
  vec2 p = uv * 7.0 + vec2(u_time * 0.25, u_time * 0.1);
  float caust = pow(abs(sin(p.x + sin(p.y * 1.3)) * sin(p.y + sin(p.x * 1.7))), 6.0);
  return c + caust * 0.25 * smoothstep(0.2, 1.0, uv.y);
}`),

  f("terminal", "Terminal", "linear-gradient(135deg,#000,#22c55e)", `
vec3 effect(vec2 uv) {
  vec2 cellPx = vec2(8.0, 12.0);
  vec2 cell = floor(gl_FragCoord.xy / cellPx);
  vec2 local = fract(gl_FragCoord.xy / cellPx);
  float l = luma(tex((cell + 0.5) * cellPx / u_res));
  // Glyph-ish patterns of increasing density.
  float g = 0.0;
  if (l > 0.15) g = step(abs(local.y - 0.5), 0.08) * step(abs(local.x - 0.5), 0.3);              // -
  if (l > 0.35) g = max(g, step(abs(local.x - 0.5), 0.08) * step(abs(local.y - 0.5), 0.35));      // +
  if (l > 0.55) g = max(g, step(abs(local.x - local.y), 0.1) * step(abs(local.y - 0.5), 0.4));    // x
  if (l > 0.75) g = max(g, step(0.2, local.x) * step(local.x, 0.8) * step(0.15, local.y) * step(local.y, 0.85)); // block
  float rain = fract(cell.y * 0.05 + u_time * 0.4 + hash(vec2(cell.x, 0.0)));
  return vec3(0.1, 1.0, 0.35) * g * (0.55 + 0.45 * rain);
}`, false),

  f("emboss", "Clay", "linear-gradient(135deg,#d6d3d1,#a8a29e)", `
vec3 effect(vec2 uv) {
  vec2 px = 1.5 / u_res;
  float a = luma(tex(uv - px)), b = luma(tex(uv + px));
  float e = (b - a) * 3.0 + 0.5;
  return mix(vec3(e), tex(uv) * 0.6 + vec3(0.3), 0.35) * vec3(1.02, 0.98, 0.94);
}`),

  // ---- added filters

  f("cyberpunk", "Cyberpunk", "linear-gradient(135deg,#06b6d4,#d946ef)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  // Soft glow from a few wide taps
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785;
    glow += tex(uv + vec2(cos(a), sin(a)) * 9.0 / u_res);
  }
  glow /= 8.0;
  float l = luma(c);
  vec3 grade = mix(vec3(0.02, 0.2, 0.32), vec3(1.0, 0.25, 0.75), smoothstep(0.15, 0.85, l));
  grade = mix(grade, vec3(0.7, 1.0, 1.0), smoothstep(0.85, 1.0, l));
  vec3 o = mix(c, grade * (0.6 + l * 0.7), 0.75) + max(glow - 0.55, 0.0) * vec3(0.9, 0.4, 1.0) * 1.4;
  return contrast(o, 1.12) * vignette(uv, 0.4);
}`),

  f("vaporwave", "Vaporwave", "linear-gradient(135deg,#f9a8d4,#67e8f9)", `
vec3 effect(vec2 uv) {
  vec2 off = vec2(2.5, 0.0) / u_res;
  vec3 c = vec3(tex(uv - off).r, tex(uv).g, tex(uv + off).b);
  float l = luma(c);
  vec3 g = mix(vec3(0.42, 0.18, 0.65), vec3(1.0, 0.55, 0.8), l);
  g = mix(g, vec3(0.45, 0.95, 1.0), smoothstep(0.7, 1.0, l));
  float scan = 0.94 + 0.06 * sin(uv.y * u_res.y * 1.6);
  return mix(c, g, 0.7) * scan + 0.03;
}`),

  f("sincity", "Sin City", "linear-gradient(135deg,#111827 50%,#dc2626 50%)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  vec3 hsv = rgb2hsv(c);
  float red = smoothstep(0.08, 0.02, min(hsv.x, 1.0 - hsv.x)) * smoothstep(0.35, 0.55, hsv.y);
  float l = smoothstep(0.2, 0.8, luma(c));
  vec3 bw = vec3(pow(l, 1.3));
  return mix(bw, vec3(0.95, 0.05, 0.08) * (0.5 + hsv.z), red) * vignette(uv, 0.5);
}`),

  f("bloom", "Bloom", "radial-gradient(circle,#fff7ed,#fdba74)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  vec3 acc = vec3(0.0);
  float w = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    for (int r = 1; r <= 2; r++) {
      vec3 s = tex(uv + vec2(cos(a), sin(a)) * float(r) * 10.0 / u_res);
      acc += max(s - 0.72, 0.0);
      w += 1.0;
    }
  }
  vec3 o = c * 0.94 + acc / w * 1.6 * vec3(1.0, 0.92, 0.82);
  return saturate3(o, 1.08) * 1.02;
}`),

  f("halftone", "Halftone", "radial-gradient(circle,#111 30%,#fef3c7 32%)", `
vec3 effect(vec2 uv) {
  vec3 c = tex(uv);
  vec3 cmy = 1.0 - c;
  float k = min(cmy.r, min(cmy.g, cmy.b));
  vec3 ink = vec3(0.0);
  float cell = max(5.0, u_res.y / 160.0);
  vec4 ang = vec4(0.26, 1.31, 0.0, 0.79);
  vec4 amt = vec4(cmy - k, k);
  vec3 paper = vec3(0.99, 0.97, 0.9);
  vec3 col = paper;
  for (int i = 0; i < 4; i++) {
    float a = ang[i];
    mat2 R = mat2(cos(a), -sin(a), sin(a), cos(a));
    vec2 p = R * (uv * u_res) / cell;
    vec2 g = fract(p) - 0.5;
    float r = sqrt(amt[i]) * 0.62;
    float dot_ = smoothstep(r + 0.06, r - 0.06, length(g));
    vec3 inkc = i == 0 ? vec3(0.0, 0.68, 0.94) : i == 1 ? vec3(0.93, 0.0, 0.55) : i == 2 ? vec3(1.0, 0.9, 0.0) : vec3(0.08);
    col *= mix(vec3(1.0), inkc, dot_);
  }
  return col;
}`, false),

  f("oilpaint", "Oil Paint", "linear-gradient(135deg,#b45309,#1d4ed8,#15803d)", `
vec3 effect(vec2 uv) {
  // Two-quadrant Kuwahara: pick the calmer side, giving flat painted strokes.
  vec2 px = 2.0 / u_res;
  vec3 m[4]; vec3 s[4];
  for (int q = 0; q < 4; q++) { m[q] = vec3(0.0); s[q] = vec3(0.0); }
  for (int j = 0; j <= 3; j++) for (int i = 0; i <= 3; i++) {
    vec2 d = vec2(float(i), float(j)) * px;
    vec3 a = tex(uv + vec2(-d.x, -d.y)), b = tex(uv + vec2(d.x, -d.y)), c = tex(uv + vec2(-d.x, d.y)), e = tex(uv + d);
    m[0] += a; s[0] += a * a; m[1] += b; s[1] += b * b; m[2] += c; s[2] += c * c; m[3] += e; s[3] += e * e;
  }
  vec3 best = tex(uv); float bv = 1e9;
  for (int q = 0; q < 4; q++) {
    vec3 mu = m[q] / 16.0;
    vec3 v = abs(s[q] / 16.0 - mu * mu);
    float t = v.r + v.g + v.b;
    if (t < bv) { bv = t; best = mu; }
  }
  return saturate3(best, 1.2);
}`),

  f("chromatic", "Chromatic", "linear-gradient(90deg,#ef4444,#22c55e,#3b82f6)", `
vec3 effect(vec2 uv) {
  vec2 d = uv - 0.5;
  float k = 0.012 * length(d) * 2.0;
  vec3 c = vec3(tex(uv - d * k * 1.5).r, tex(uv).g, tex(uv + d * k * 1.5).b);
  return contrast(c, 1.06) * vignette(uv, 0.35);
}`),

  f("horror", "Horror", "linear-gradient(135deg,#1a2e1a,#3f3f2f)", `
vec3 effect(vec2 uv) {
  float flick = 0.88 + 0.12 * step(0.06, hash(vec2(floor(u_time * 12.0), 1.0)));
  vec2 jit = vec2((hash(vec2(floor(u_time * 9.0), 3.0)) - 0.5) * 0.003, 0.0);
  vec3 c = tex(uv + jit);
  float l = luma(c);
  vec3 g = mix(vec3(0.02, 0.04, 0.03), vec3(0.62, 0.7, 0.55), smoothstep(0.05, 0.9, l));
  g += grain(uv, u_time) * 0.12;
  // Dark smudges creeping in from the edges
  vec2 q = uv - 0.5; q.x *= u_res.x / u_res.y;
  float edge = smoothstep(0.3, 0.75, length(q) + (hash(floor(uv * 40.0)) - 0.5) * 0.05);
  return g * flick * (1.0 - edge * 0.85);
}`),

  f("bloodmoon", "Blood Moon", "radial-gradient(circle,#fecaca,#7f1d1d 70%)", `
vec3 effect(vec2 uv) {
  float l = luma(tex(uv));
  vec3 c = mix(vec3(0.05, 0.0, 0.01), vec3(0.85, 0.08, 0.06), smoothstep(0.05, 0.75, l));
  c = mix(c, vec3(1.0, 0.75, 0.6), smoothstep(0.82, 1.0, l));
  return c * vignette(uv, 0.6);
}`),

  f("ink", "Ink", "linear-gradient(135deg,#f5f0e6 60%,#111 60%)", `
vec3 effect(vec2 uv) {
  float e = sobel(uv, 1.2);
  float l = luma(tex(uv));
  vec3 paper = vec3(0.96, 0.93, 0.86) * (0.96 + 0.04 * hash(floor(uv * u_res / 3.0)));
  float hatch = step(0.5, fract((uv.x + uv.y) * u_res.y / 7.0)) * smoothstep(0.45, 0.2, l);
  float inkAmt = clamp(smoothstep(0.18, 0.5, e) + hatch * 0.55 + smoothstep(0.15, 0.05, l), 0.0, 1.0);
  return mix(paper, vec3(0.07, 0.07, 0.1), inkAmt);
}`, false),

  f("watercolor", "Watercolor", "linear-gradient(135deg,#bae6fd,#fbcfe8,#fde68a)", `
vec3 effect(vec2 uv) {
  vec2 w = vec2(hash(floor(uv * 60.0)), hash(floor(uv * 60.0) + 7.0)) - 0.5;
  vec3 c = tex(uv + w * 4.0 / u_res);
  vec3 b = (tex(uv + vec2(4.0, 0.0) / u_res) + tex(uv - vec2(4.0, 0.0) / u_res) + tex(uv + vec2(0.0, 4.0) / u_res) + tex(uv - vec2(0.0, 4.0) / u_res)) * 0.25;
  vec3 col = floor(mix(c, b, 0.5) * 6.0 + 0.5) / 6.0;
  float edge = smoothstep(0.25, 0.6, sobel(uv, 2.0));
  vec3 paper = vec3(0.98, 0.96, 0.92);
  col = mix(paper, col, 0.85) * (1.0 - edge * 0.35);
  return saturate3(col, 1.15);
}`),
];

export const FILTERS_BY_ID = new Map(FILTERS.map((x) => [x.id, x]));
