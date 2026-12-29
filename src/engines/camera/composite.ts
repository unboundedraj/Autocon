// Seats the 3D mask in the camera picture: a contact shadow on the neck and shoulders, camera
// softness, grain, black level and white balance, a hint of background light on the rim, and
// bloom around glowing parts.
//
// Privacy: wherever the mask is opaque it stays opaque. Softening only ever adds coverage outside
// the outline, and light spilled onto the rim is taken from outside the mask, never from behind it.
import type { GL, Target } from "./gl";
import type { Face, Viewport } from "./vision";
import { CAMERA_MAP, COMMON } from "./shaders";

/** 0: cut-out only (plus grain and softness). 1: shadow, rim light, bloom. 2: adds the person mask to the shadow. */
export type QualityLevel = 0 | 1 | 2;

const LAYER = /* glsl */ `
uniform sampler2D u_layer; // the mask picture (premultiplied, unmirrored), with an optional glow-only strip below it
uniform vec4 u_main;       // where the picture sits in that texture: offset.xy, scale.zw
uniform vec4 u_glow;       // where the glow strip sits; zero scale when absent
uniform float u_mirror;
vec4 layerAt(vec2 uv, vec4 part) {
  vec2 o = clamp(uv, 0.002, 0.998);
  if (u_mirror > 0.5) o.x = 1.0 - o.x;
  return texture(u_layer, part.xy + o * part.zw);
}
`;

/** Quarter-size source for the blurs: light that blooms in rgb, the mask's silhouette in alpha. */
const MATTE_FS = COMMON + LAYER + /* glsl */ `
uniform vec2 u_px;
void main() {
  vec4 s = vec4(0.0);
  vec3 hot = vec3(0.0);
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
    vec4 c = layerAt(vUv + (vec2(i, j) - 0.5) * 2.0 * u_px, u_main);
    s += c * 0.25;
    // Only highlights that have reached white, not simply pale masks.
    hot += c.rgb * smoothstep(0.975, 1.0, min(c.r, min(c.g, c.b))) * 0.25;
  }
  vec3 glow = vec3(0.0);
  if (u_glow.z > 0.0) {
    glow = layerAt(vUv, u_glow).rgb;
    glow *= smoothstep(0.1, 0.35, max(glow.r, max(glow.g, glow.b)));
  }
  outColor = vec4(max(glow, hot * 0.6), s.a);
}`;

/** The scene around the mask, weighted so nothing behind the mask contributes. */
const AROUND_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
uniform sampler2D u_matte;
void main() {
  float w = 1.0 - smoothstep(0.0, 0.05, texture(u_matte, vUv).a);
  outColor = vec4(texture(u_src, vUv).rgb * w, w);
}`;

const BLUR4_FS = COMMON + /* glsl */ `
uniform sampler2D u_src;
uniform vec2 u_dir; // one standard deviation, in uv
void main() {
  vec4 s = vec4(0.0);
  float n = 0.0;
  for (int i = -6; i <= 6; i++) {
    float t = float(i) * 0.4, w = exp(-0.5 * t * t);
    s += texture(u_src, vUv + u_dir * t) * w;
    n += w;
  }
  outColor = s / n;
}`;

const SEAT_FS = COMMON + CAMERA_MAP + LAYER.replace("uniform float u_mirror;\n", "") + /* glsl */ `
uniform sampler2D u_src;
uniform sampler2D u_near;    // tight blur of the matte: bloom core, rim width
uniform sampler2D u_far;     // wide blur of the matte: bloom halo, shadow
uniform sampler2D u_around;  // blurred surroundings
uniform sampler2D u_person;
uniform float u_effects;     // 0 or 1: the blurred inputs are valid
uniform float u_hasPerson;
uniform vec2 u_shadowOff;    // uv, away from the key light
uniform float u_shadow;
uniform vec4 u_neck[2];      // centre.xy (px), half width, height, when there's no person mask
uniform vec4 u_neckUp[2];    // unit vector toward the top of the head
uniform float u_soft;        // px
uniform float u_grain;
uniform vec2 u_grainCells;
uniform float u_seed;
uniform vec3 u_black;
uniform vec3 u_balance;

// Integer hash (PCG): no visible pattern, unlike the usual fract/sin tricks.
float grainAt(vec2 c) {
  uvec3 v = uvec3(uvec2(ivec2(c) + 4096), uint(u_seed)) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x;
  return (float(v.x) + float(v.y)) / 4294967295.0 - 1.0;
}
float grain(vec2 uv) {
  // As coarse as the camera's own pixels, blended like an upscaled video.
  vec2 p = uv * u_grainCells - 0.5, i = floor(p), f = p - i;
  return mix(mix(grainAt(i), grainAt(i + vec2(1, 0)), f.x), mix(grainAt(i + vec2(0, 1)), grainAt(i + vec2(1, 1)), f.x), f.y);
}
float neckAt(vec2 p) {
  float r = 0.0;
  for (int k = 0; k < 2; k++) {
    if (u_neck[k].z <= 0.0) continue;
    vec2 d = p - u_neck[k].xy, up = u_neckUp[k].xy;
    float along = -dot(d, up) / u_neck[k].w, side = abs(dot(d, vec2(up.y, -up.x))) / u_neck[k].z;
    // The neck, widening into the shoulders.
    side /= 1.0 + 1.2 * smoothstep(0.35, 1.0, along);
    r = max(r, (1.0 - smoothstep(0.75, 1.05, side)) * smoothstep(-0.9, -0.5, along) * (1.0 - smoothstep(0.8, 1.6, along)));
  }
  return r;
}

void main() {
  vec3 scene = texture(u_src, vUv).rgb;
  vec4 m = layerAt(vUv, u_main);
  vec2 r = u_soft / u_res;
  vec4 soft = m * 0.4 + 0.15 * (layerAt(vUv + vec2(r.x, 0.0), u_main) + layerAt(vUv - vec2(r.x, 0.0), u_main)
            + layerAt(vUv + vec2(0.0, r.y), u_main) + layerAt(vUv - vec2(0.0, r.y), u_main));
  float a = max(m.a, soft.a); // softening may widen the mask, never thin it
  vec3 col = soft.a > 0.002 ? clamp(soft.rgb / soft.a, 0.0, 1.0) : vec3(0.0);

  if (u_effects > 0.5) {
    float body = u_hasPerson > 0.5 ? smoothstep(0.35, 0.8, texture(u_person, camUv(vUv)).r) : neckAt(gl_FragCoord.xy);
    float shade = texture(u_far, vUv + u_shadowOff).a;
    float contact = texture(u_near, vUv).a; // tighter and darker right at the rim
    scene *= 1.0 - u_shadow * body * min(1.0, shade * 1.15 + contact * 0.35) * vec3(0.94, 1.0, 1.03);

    vec4 around = texture(u_around, vUv);
    float rim = 1.0 - smoothstep(0.55, 0.92, texture(u_near, vUv).a);
    col += (around.rgb / max(around.a, 0.05)) * smoothstep(0.0, 0.05, around.a) * (1.0 - col) * rim * 0.22;
  }
  col = u_black + col * u_balance * (1.0 - u_black);
  col += grain(vUv) * u_grain * (1.0 - 0.5 * dot(col, vec3(0.333)));

  vec3 o = mix(scene, clamp(col, 0.0, 1.0), a);
  if (u_effects > 0.5) {
    vec3 bloom = texture(u_near, vUv).rgb * 0.4 + texture(u_far, vUv).rgb * 0.75;
    o = 1.0 - (1.0 - o) * (1.0 - clamp(bloom, 0.0, 1.0));
  }
  outColor = vec4(o, 1.0);
}`;

export type LayerInfo = {
  /** Offsets and scales of the picture and the glow strip inside the uploaded texture (y up). */
  main: number[];
  glow: number[];
  /** Direction toward the key light in the camera picture (x right, y up). */
  light: { x: number; y: number };
  noise: number;
  black: number[];
  balance: number[];
};

export class MaskCompositor {
  private t: Target[] = [];
  constructor(private g: GL) {}

  /** Draws `src` with the mask seated in it into `out`. */
  draw(out: Target, src: WebGLTexture, layer: WebGLTexture, person: WebGLTexture | null, faces: Face[], vp: Viewport, videoW: number, t: number, L: LayerInfo, quality: QualityLevel) {
    const g = this.g, W = out.w, H = out.h;
    const qw = Math.max(2, Math.round(W / 4)), qh = Math.max(2, Math.round(H / 4));
    for (let i = 0; i < 5; i++) this.t[i] = g.target(qw, qh, this.t[i]);
    const [matte, near, far, around, tmp] = this.t;
    const mirror = vp.mirror ? 1 : 0;
    const part = { u_mirror: mirror, u_main: L.main, u_glow: L.glow };
    const face = Math.max(20, ...faces.map((f) => f.width));
    const fx = quality > 0;
    if (fx) {
      const matteP = g.program("matte", MATTE_FS), blur = g.program("blur4", BLUR4_FS);
      g.draw(matteP, matte, { u_layer: layer }, { ...part, u_px: [1 / W, 1 / H] });
      const smear = (from: Target, to: Target, sigmaPx: number) => {
        g.draw(blur, tmp, { u_src: from.tex }, { u_dir: [sigmaPx / W, 0] });
        g.draw(blur, to, { u_src: tmp.tex }, { u_dir: [0, sigmaPx / H] });
      };
      smear(matte, near, face * 0.022);
      smear(near, far, face * 0.085);
      g.draw(g.program("around", AROUND_FS), around, { u_src: src, u_matte: matte.tex }, {});
      smear(around, around, face * 0.07);
    }
    const neck = new Float32Array(8), up = new Float32Array(8);
    faces.slice(0, 2).forEach((f, k) => {
      neck.set([f.chin.x, H - f.chin.y, f.width * 0.47, f.height * 0.75], k * 4);
      up.set([f.up.x, -f.up.y, 0, 0], k * 4);
    });
    const lx = L.light.x * (vp.mirror ? -1 : 1);
    const vw = videoW * vp.crop.w; // camera pixels across the picture
    const scale = W / Math.max(1, vw);
    g.draw(g.program("seat", SEAT_FS), out, { u_src: src, u_layer: layer, u_near: near.tex, u_far: far.tex, u_around: around.tex, ...(person ? { u_person: person } : {}) }, {
      ...part, u_res: [W, H], u_crop: [vp.crop.x, vp.crop.y, vp.crop.w, vp.crop.h],
      u_effects: fx ? 1 : 0, u_hasPerson: person ? 1 : 0,
      u_shadowOff: [(lx * face * 0.16) / W, ((0.1 + 0.16 * Math.max(0, L.light.y)) * face) / H],
      u_shadow: 0.34, u_neck: neck, u_neckUp: up,
      u_soft: Math.max(0.6, Math.min(1.6, scale * 0.6)),
      u_grain: L.noise * 3.2, u_grainCells: [vw, vw * (H / W)], u_seed: Math.floor((t * 30) % 65536),
      u_black: L.black, u_balance: L.balance,
    });
  }
}
