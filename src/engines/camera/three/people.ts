// Cartoon people: one animated head (scripts/build-person.mjs), dressed as different characters
// with their own features, hair, beards and glasses. All of them are original designs.
import * as THREE from "three";
import type { Avatar } from "./avatars";
import { eyeMaterial, type EyeLook } from "./eyes";
import { ShapeSmoother } from "./glb";
import { LockBuilder, hairLocks, type HairStyle } from "./hair";
import { baseballCap, clothMask, pokedTongue } from "./wear";
import { SculptRig, TipSprings, lidGeometry, loadSculpt, type Sculpt } from "./sculpt";

const EYE = new THREE.Vector3(3.75, 2.45, 6.35), EYE_R = 2.45, EYE_FLAT = 0.76; // must match the build script
const MOUTH_Y = -5.1;
const { lerp, smoothstep } = THREE.MathUtils;

type Look = {
  skin: string;
  /** Tint of cheeks, nose, ears and lips. */
  flush: string;
  lips: string;
  hair: string;
  /** Colour of the light catching the hair. */
  gloss: string;
  style: HairStyle;
  /** Sides cut short, fading into the skin. */
  fade?: boolean;
  beard?: "full" | "moustache" | "goatee";
  brows: { colour?: string; thick: number };
  eyes: Pick<EyeLook, "inner" | "outer" | "fleck">;
  lashes?: boolean;
  /** Strength, 1 = faint. */
  freckles?: number;
  glasses?: { colour: string; round: boolean; /** Tube radius, cm. */ thick?: number };
  /** Strength of the blush on the cheeks, 1 = natural. */
  blush?: number;
  /** Colour of a cloth face mask. */
  mask?: string;
  cap?: { colour: string; badge?: string };
  /** Pokes the tongue out when the mouth opens. */
  cheeky?: boolean;
  /** Expression worn at rest, by ARKit name. */
  rest?: Record<string, number>;
  hoops?: { colour: string; size: number; tube: number };
  /** Colour of stud earrings. */
  studs?: string;
  /** Identity shapes of the shared head, 0..1. */
  shape: Record<string, number>;
};

const BROWN = { inner: [0.2, 0.075, 0.02], outer: [0.045, 0.014, 0.005], fleck: [0.32, 0.14, 0.04] } as const;
const DARK = { inner: [0.09, 0.045, 0.018], outer: [0.02, 0.009, 0.005], fleck: [0.2, 0.11, 0.04] } as const;
const HAZEL = { inner: [0.3, 0.17, 0.04], outer: [0.06, 0.06, 0.02], fleck: [0.45, 0.28, 0.07] } as const;
const GREEN = { inner: [0.2, 0.3, 0.09], outer: [0.02, 0.09, 0.045], fleck: [0.42, 0.42, 0.13] } as const;
const BLUE = { inner: [0.2, 0.4, 0.55], outer: [0.02, 0.1, 0.24], fleck: [0.45, 0.6, 0.65] } as const;

const CAST: Record<string, Look> = {
  kabir: { skin: "#d9a27c", flush: "#c9604a", lips: "#b8705c", hair: "#1c1917", gloss: "#6b625c", style: "quiff", fade: true, beard: "full", brows: { thick: 0.58 }, eyes: BROWN, shape: { idJawWide: 0.6, idNoseBig: 0.35 } },
  zoya: { skin: "#c98c64", flush: "#c4523f", lips: "#b0434a", hair: "#3b1f16", gloss: "#b06a48", style: "waves", brows: { thick: 0.42 }, eyes: HAZEL, lashes: true, shape: { idJawSlim: 0.9, idNoseSmall: 0.6, idLipsFull: 0.8 } },
  theo: { skin: "#f0c3a2", flush: "#e0705a", lips: "#c97f6e", hair: "#a8451c", gloss: "#f09a5c", style: "curls", brows: { colour: "#8a3a18", thick: 0.46 }, eyes: BLUE, freckles: 1, glasses: { colour: "#20242c", round: true }, shape: { idCheeksFull: 0.4, idNoseSmall: 0.2 } },
  amara: { skin: "#7a4a30", flush: "#93392b", lips: "#8f3f3b", hair: "#191312", gloss: "#5e4640", style: "afro", brows: { thick: 0.44 }, eyes: BROWN, lashes: true, hoops: { colour: "#e2b04a", size: 1.5, tube: 0.17 }, shape: { idNoseWide: 0.6, idLipsFull: 1, idJawSlim: 0.4 } },
  hana: { skin: "#eec09b", flush: "#e2735f", lips: "#cf5d5f", hair: "#17151b", gloss: "#6f6a86", style: "bob", brows: { thick: 0.38 }, eyes: BROWN, lashes: true, shape: { idNoseSmall: 0.9, idJawSlim: 0.6, idCheeksFull: 0.3 } },
  gus: { skin: "#e8b595", flush: "#d8604e", lips: "#b87465", hair: "#c9c6c2", gloss: "#ffffff", style: "combed", beard: "moustache", brows: { colour: "#b9b5b0", thick: 0.7 }, eyes: GREEN, glasses: { colour: "#8a6a3a", round: false }, shape: { idNoseBig: 1, idJawWide: 1, idCheeksFull: 0.8 } },
  dev: { skin: "#dfab85", flush: "#c9604a", lips: "#b8705c", hair: "#1a1817", gloss: "#5f5954", style: "bun", fade: true, beard: "full", brows: { thick: 0.5 }, eyes: BROWN, glasses: { colour: "#26282b", round: false, thick: 0.46 }, mask: "#a4a6aa", shape: { idJawWide: 0.3 } },
  mina: { skin: "#eebf98", flush: "#e8766a", lips: "#cf6a63", hair: "#1f1a18", gloss: "#9a857a", style: "long", brows: { thick: 0.4 }, eyes: DARK, lashes: true, blush: 1.7, rest: { mouthSmileLeft: 0.3, mouthSmileRight: 0.28 }, shape: { idNoseSmall: 0.8, idJawSlim: 0.7, idLipsFull: 0.1 } },
  freya: { skin: "#f4cdb2", flush: "#e27f6c", lips: "#d08a7c", hair: "#a98549", gloss: "#f2d79a", style: "straight", brows: { colour: "#94733f", thick: 0.36 }, eyes: BLUE, lashes: true, freckles: 2, rest: { mouthSmileLeft: 0.5, mouthSmileRight: 0.42 }, shape: { idNoseBig: 0.3, idCheeksFull: 0.1, idJawSlim: 0.3 } },
  milo: { skin: "#c98f68", flush: "#bd5743", lips: "#b06a58", hair: "#2a1d17", gloss: "#6e5648", style: "cropped", brows: { thick: 0.42 }, eyes: BROWN, glasses: { colour: "#202226", round: true, thick: 0.22 }, cap: { colour: "#17181b", badge: "#f4f4f2" }, cheeky: true, rest: { mouthSmileLeft: 0.6, mouthSmileRight: 0.45 }, shape: { idNoseBig: 0.2, idCheeksFull: 0.15 } },
  tara: { skin: "#cf9468", flush: "#c8604a", lips: "#b9695a", hair: "#4a3024", gloss: "#a07a62", style: "braids", brows: { colour: "#33211a", thick: 0.4 }, eyes: HAZEL, lashes: true, hoops: { colour: "#d9dbe0", size: 2.0, tube: 0.09 }, cap: { colour: "#d8606c" }, rest: { mouthSmileLeft: 0.8, mouthSmileRight: 0.74 }, shape: { idNoseSmall: 0.3, idLipsFull: 0.3 } },
  isla: { skin: "#f0c09c", flush: "#e5786c", lips: "#d2588a", hair: "#4b3126", gloss: "#a98066", style: "ponytail", brows: { thick: 0.4 }, eyes: HAZEL, lashes: true, blush: 1.3, rest: { mouthSmileLeft: 0.74, mouthSmileRight: 0.8 }, shape: { idNoseSmall: 0.4, idJawSlim: 0.3 } },
  leo: { skin: "#f2c6a6", flush: "#e0806c", lips: "#cf8a78", hair: "#3c241b", gloss: "#a5745a", style: "swept", fade: true, brows: { thick: 0.52 }, eyes: BROWN, glasses: { colour: "#34383d", round: false, thick: 0.42 }, studs: "#c9ccd2", rest: { browOuterUpLeft: 0.4, mouthFrownRight: 0.15 }, shape: { idNoseSmall: 0.1 } },
  nora: { skin: "#d9a37a", flush: "#cf6d58", lips: "#c0727a", hair: "#38241c", gloss: "#94705c", style: "sleek", brows: { thick: 0.42 }, eyes: DARK, lashes: true, hoops: { colour: "#e2b04a", size: 1.9, tube: 0.2 }, rest: { mouthSmileLeft: 0.42, mouthSmileRight: 0.2 }, shape: { idNoseSmall: 0.5, idLipsFull: 0.3, idJawSlim: 0.4 } },
};

// ------------------------------------------------------------------ where hair grows

/** Height of the skin above or below the hairline, in cm: positive is under hair. */
function hairline(x: number, y: number, z: number, look: Look) {
  const ax = Math.abs(x), high = { combed: 1.7, quiff: 1.2, curls: 1.1, afro: 1.1, waves: 0.3, bob: 0, bun: 1.4, long: 0.5, straight: 0.6, cropped: 0.6, sleek: 0.8, braids: 0.8, ponytail: 0.5, swept: 1.2 }[look.style];
  const front = 8.9 + high - 0.052 * ax * ax * (1 - high * 0.12);
  const sides = look.fade ? 5.6 : 0.8, nape = look.fade ? 3.5 : -5.2;
  const t = smoothstep(-z, -3.2, 1.2), u = smoothstep(-z, 2.5, 6);
  const line = lerp(lerp(front, sides, t), nape, u);
  const ear = Math.hypot((y - 0.7) / 1.25, z + 2.5) - 2.7 + Math.max(0, 8.2 - ax) * 1.5;
  return Math.min(y - line, y < 5 ? ear : 9);
}

/** The same for a beard. `lip` is the distance outside the lips. */
function beardline(x: number, y: number, z: number, lip: number, kind: NonNullable<Look["beard"]>) {
  const ax = Math.abs(x);
  if (kind === "moustache") return Math.min(-2.7 - 0.07 * ax * ax - y, 4.5 - ax, lip - 0.3, (y - MOUTH_Y + 0.25) * 1.5, z - 3);
  // Cheek line rising to the sideburns, moustache under the nose, a little clear skin below the lip.
  const top = ax < 3.3 ? -3.0 - 0.02 * ax * ax : -3.2 + 5.4 * ((ax - 3.3) / 5.6) ** 1.8;
  const clear = y < MOUTH_Y ? 0.55 + 0.75 * Math.max(0, 1 - (ax / 2.5) ** 2) : 0.55;
  const full = Math.min(top - y, lip - clear, z + 3.4);
  return kind === "goatee" ? Math.min(full, 3.9 - ax) : full;
}

// ------------------------------------------------------------------ materials

function skinMaterial(look: Look, u: Record<string, THREE.IUniform>) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.56, sheen: 0.2, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffd8c4"), specularIntensity: 0.55 });
  const c = (v: string) => ({ value: new THREE.Color(v) });
  const own = { ...u, uSkin: c(look.skin), uFlush: c(look.flush), uLips: c(look.lips), uHair: c(look.hair), uFade: { value: look.fade ? 1 : 0 }, uFreckles: { value: look.freckles ?? 0 }, uBlush: { value: look.blush ?? 1 } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 _zone;\nattribute vec3 rest;\nattribute float _shade;\nvarying vec4 vZone;\nvarying vec3 vRest;\nvarying float vShade;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvZone = _zone;\nvRest = rest;\nvShade = _shade;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec4 vZone; varying vec3 vRest; varying float vShade;
uniform vec3 uSkin, uFlush, uLips, uHair, uKey;
uniform float uFade, uFreckles, uBlush;
float gIn, gLip;
float cell(vec2 p) { vec2 i = floor(p); vec2 r = fract(sin(vec2(dot(i, vec2(127.1, 311.7)), dot(i, vec2(269.5, 183.3)))) * 43758.5453); return length(fract(p) - 0.2 - 0.6 * r) / (0.3 + 0.7 * r.x) + step(r.y, 0.3); }`)
      .replace("#include <map_fragment>", `
gIn = smoothstep(0.35, 0.65, vZone.x);
gLip = smoothstep(0.3, 0.7, vZone.y) * (1.0 - gIn);
vec3 a = vec3(abs(vRest.x), vRest.yz);
float warm = 0.34 * uBlush * smoothstep(3.6, 0.6, length((a - vec3(5.6, -1.9, 6.6)) * vec3(1.0, 1.2, 0.7)));
warm += 0.16 * smoothstep(3.0, 0.2, length((a - vec3(0.0, -1.2, 9.8)) * vec3(0.9, 1.1, 0.7))) + 0.30 * vZone.w;
vec3 col = mix(uSkin, uFlush, warm);
float dots = smoothstep(0.24, 0.12, cell(mat2(0.83, 0.56, -0.56, 0.83) * vRest.xy * 1.35) / (0.6 + 0.4 * uFreckles)) * smoothstep(3.4, 1.2, length((a - vec3(3.6, -0.7, 7.6)) * vec3(0.8, 1.5, 0.5)));
col = mix(col, uFlush * 0.55, dots * min(0.8, 0.45 * uFreckles));
// Close-cut sides, fading down to skin
float fade = uFade * smoothstep(1.6, -0.6, vRest.z) * smoothstep(-0.5, 6.0, vRest.y + max(0.0, -vRest.z - 4.0) * 0.4) * smoothstep(6.2, 7.6, a.x + max(0.0, -vRest.z) * 0.6) * (1.0 - vZone.w);
col = mix(col, uHair * 1.15, fade * 0.86);
col = mix(col, uLips, gLip * 0.85);
col *= mix(1.0, vZone.z, 0.4) * (1.0 - 0.42 * vShade);
diffuseColor.rgb = mix(col, vec3(0.10, 0.012, 0.014), gIn);`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(mix(roughness, 0.42, gLip), 0.9, gIn);")
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.sheenColor *= 1.0 - gIn;\nmaterial.specularColor *= 1.0 - gIn;")
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
// Light that travels through skin comes out redder where the surface turns from the key.
float turn = dot(normal, uKey), thin = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.30, 0.07, 0.03) * (exp(-pow((turn - 0.12) / 0.34, 2.0)) + 0.5 * thin + 0.6 * vZone.w * smoothstep(0.3, -0.4, turn)) * (1.0 - gIn);
reflectedLight.directSpecular *= 1.0 - gIn;
reflectedLight.indirectSpecular *= 1.0 - gIn;`);
  };
  return m;
}

/** Hair, for locks and for the parts that grow straight off the head (`shell`). */
function hairMaterial(look: Look, u: Record<string, THREE.IUniform>, shell: boolean) {
  const m = new THREE.MeshPhysicalMaterial({ color: look.hair, roughness: 0.5, specularColor: new THREE.Color(look.gloss), specularIntensity: 1, sheen: shell ? 0.08 : 0.35, sheenRoughness: 0.4, sheenColor: new THREE.Color(look.gloss) });
  if (!shell) { m.anisotropy = 0.55; m.anisotropyRotation = Math.PI / 2; }
  m.customProgramCacheKey = () => `hair ${shell}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nvarying float vTone;\nuniform vec3 uSway;\n${shell ? "attribute float _grow;\nattribute vec3 rest;\nvarying vec3 vRest;" : "attribute float _tone, _sway;"}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${shell ? "transformed += normalize(objectNormal) * _grow;\nvTone = smoothstep(-0.05, 0.4, _grow) * 0.45 + 0.55;\nvRest = rest;" : "transformed += uSway * _sway;\nvTone = _tone;"}`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vTone;${shell ? "\nvarying vec3 vRest;" : ""}`)
      // Faint combed grooves keep big smooth areas from looking like plastic.
      .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.rgb *= vTone;${shell ? "\ndiffuseColor.rgb *= 0.9 + 0.1 * sin(vRest.x * 5.0 + sin(vRest.y * 1.3) * 1.6) * smoothstep(14.0, 4.0, abs(vRest.x) + 4.0);" : ""}`);
  };
  return m;
}

// ------------------------------------------------------------------ parts

/** Depth of the head's front surface at a point, for resting things on the face. */
function frontOf(m: Sculpt) {
  return (x: number, y: number) => {
    let best = 9, z = 0;
    for (let i = 0; i < m.pos.length; i += 3) {
      if (m.pos[i + 2] < 0) continue;
      const d = (m.pos[i] - x) ** 2 + (m.pos[i + 1] - y) ** 2;
      if (d < best - 0.02 || (d < best + 0.02 && m.pos[i + 2] > z)) { best = d; z = m.pos[i + 2]; }
    }
    return z;
  };
}

/** Keep the triangles of the head that a growth field reaches, as a shell sharing the head's motion. */
function growth(m: Sculpt, rig: SculptRig, field: (x: number, y: number, z: number, lip: number) => number, thick: number, slope: number) {
  const n = m.pos.length / 3, grow = new Float32Array(n), mouth = m.geometry.getAttribute("_mouth"), zone = m.geometry.getAttribute("_zone");
  for (let i = 0; i < n; i++) {
    const f = zone.getX(i) > 0.3 ? -1 : Math.min(field(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2], mouth.getX(i)), (0.4 - zone.getW(i)) * 3);
    // Rises steeply from under the skin, then rounds off.
    grow[i] = f <= 0 ? Math.max(-0.3, f * slope) : thick * (1 - Math.exp((-f * slope) / thick));
  }
  const ix = m.index.array, out: number[] = [];
  for (let t = 0; t < ix.length; t += 3) if (Math.max(grow[ix[t]], grow[ix[t + 1]], grow[ix[t + 2]]) > 0) out.push(ix[t], ix[t + 1], ix[t + 2]);
  const g = new THREE.BufferGeometry();
  g.setIndex(out);
  g.setAttribute("position", rig.position);
  g.setAttribute("normal", rig.normal);
  g.setAttribute("rest", new THREE.BufferAttribute(m.pos, 3));
  g.setAttribute("_grow", new THREE.BufferAttribute(grow, 1));
  return g;
}

/** A row of teeth as one smooth curved strip. */
function teeth(top: number, bottom: number) {
  const U = 48, H = 8, pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let j = 0; j <= H; j++) for (let i = 0; i <= U; i++) {
    const x = lerp(-3.35, 3.35, i / U), v = j / H, gap = 0.035 * Math.exp(-((((x / 0.62 + 100.5) % 1) - 0.5) ** 2) / 0.004);
    pos.push(x, lerp(top, bottom + Math.sign(top - bottom) * 0.035 * x * x, v) + 0.055 * x * x, 7.8 - 0.2 * x * x - 0.5 * Math.max(0, v - 0.72) ** 2 * 5 - gap);
    const lit = lerp(1, 0.16, smoothstep(Math.abs(x), 1.5, 3.1)); // the back ones sit in the shade of the cheeks
    col.push(lit, lit * 0.97, lit * 0.95);
    if (i < U && j < H) { const a = j * (U + 1) + i, b = a + U + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color: "#f4f0e8", vertexColors: true, roughness: 0.3, clearcoat: 0.5, side: THREE.DoubleSide }));
}

function person(look: Look): Avatar {
  const root = new THREE.Group(), smooth = new ShapeSmoother();
  const u = { uKey: { value: new THREE.Vector3(0, 0, 1) }, uSway: { value: new THREE.Vector3() } };
  let rig: SculptRig | null = null;
  const browColour = look.brows.colour ?? look.hair;

  const eyes = [1, -1].map((side) => {
    const g = new THREE.Group();
    g.position.set(EYE.x * side, EYE.y, EYE.z);
    g.rotation.y = side * 0.12;
    g.scale.z = EYE_FLAT;
    const eu = { uLight: { value: new THREE.Vector3() }, uLid: { value: 0.7 }, uGlint: { value: new THREE.Vector3(0, 0, 1) }, uPupil: { value: 0.42 }, uGaze: { value: new THREE.Matrix3() } };
    const ball = new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 56, 40), eyeMaterial(eu, { ...look.eyes, white: [0.84, 0.83, 0.82], size: 0.6, glint: 0.982 }));
    const lid = (up: boolean) => {
      const m = new THREE.Mesh(lidGeometry(up, EYE_R, look.skin, up ? "#1d1311" : new THREE.Color(look.skin).lerp(new THREE.Color(look.flush), 0.25).multiplyScalar(0.9).getStyle()), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.55, side: THREE.DoubleSide }));
      if (!up) {
        // Light the lower lid like the cheek it runs into, so it doesn't read as a bag under the eye.
        const n = m.geometry.getAttribute("normal"), v = new THREE.Vector3(), face = new THREE.Vector3(side * 0.2, 0.75, 0.75).normalize() /* the lid itself is tilted down */;
        for (let i = 0; i < n.count; i++) { v.fromBufferAttribute(n, i).lerp(face, 0.88).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
      }
      return m;
    };
    const up = lid(true), low = lid(false);
    if (look.lashes) {
      const dark = new THREE.MeshStandardMaterial({ color: "#17100f", roughness: 0.6 });
      for (let k = 0; k < 5; k++) {
        const a = lerp(0.95, 0.22, k / 4), from = new THREE.Vector3(side * Math.cos(a) * EYE_R * 1.06, 0.04, Math.sin(a) * EYE_R * 1.06);
        const tip = from.clone().add(new THREE.Vector3(side * (0.45 + 0.2 * k), 0.55 + 0.05 * k, 0.55 - 0.12 * k));
        const curve = new THREE.QuadraticBezierCurve3(from, from.clone().lerp(tip, 0.6).add(new THREE.Vector3(side * 0.12, -0.14, 0.1)), tip);
        const t = new THREE.TubeGeometry(curve, 8, 0.095, 6), p = t.getAttribute("position"), at = new THREE.Vector3(), c = new THREE.Vector3();
        for (let i = 0; i < p.count; i++) { const v = Math.floor(i / 7) / 8; curve.getPoint(v, c); at.fromBufferAttribute(p, i).sub(c).multiplyScalar(1 - v * 0.8).add(c); p.setXYZ(i, at.x, at.y, at.z); }
        up.add(new THREE.Mesh(t, dark));
      }
    }
    const brow = new THREE.Group();
    g.add(ball, up, low);
    root.add(g, brow);
    return { side, u: eu, ball, up, low, brow };
  });

  const upper = teeth(-3.7, -5.05), lower = teeth(-6.5, -5.5), jaw = new THREE.Group();
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 20), new THREE.MeshPhysicalMaterial({ color: "#cf5563", roughness: 0.45, clearcoat: 0.4 }));
  tongue.scale.set(1.9, 0.7, 2.6);
  tongue.position.set(0, -6.25, 4.7);
  jaw.add(lower, tongue);
  root.add(upper, jaw);

  const tongueOut = look.cheeky ? pokedTongue() : null;
  if (tongueOut) root.add(tongueOut.mesh);
  if (look.mask) upper.visible = jaw.visible = false;
  let drape: THREE.Mesh | null = null;

  const sway = new TipSprings([new THREE.Vector3(0, -8, -4)], 90, 6, 0.8, 2.4);
  const tmp = new THREE.Vector3(), view = new THREE.Vector3(), inv = new THREE.Matrix4();
  const avatar: Avatar = {
    root,
    ready: false,
    update: (_e, t, ctx) => {
      const s = smooth.next(ctx.shapes, t);
      const g = (k: string) => Math.max(s.get(k) ?? 0, look.rest?.[k] ?? 0);
      const smile = { Left: g("mouthSmileLeft"), Right: g("mouthSmileRight") }, happy = (smile.Left + smile.Right) / 2;
      const open = Math.min(1, g("jawOpen") * 1.3);
      // A real grin shows teeth even with the jaw nearly shut.
      const part = Math.max(0, happy - 0.3) * 0.75 * (1 - open * 0.8);
      const poke = tongueOut ? smoothstep(open, 0.32, 0.6) : 0;
      rig?.pose((name) => {
        const w = g(name);
        if (name.startsWith("id")) return look.shape[name] ?? 0;
        if (name === "jawOpen") return open;
        if (look.mask && name.startsWith("mouth")) return 0; // hidden, and the cloth hangs over it
        if (name === "mouthLowerDown" && tongueOut) return Math.min(1, part * 0.7 + poke * 0.4);
        if (name === "mouthUpperUp") return Math.min(1, part + (g("mouthUpperUpLeft") + g("mouthUpperUpRight")) * 0.4);
        if (name === "mouthLowerDown") return Math.min(1, part * 0.7 + (g("mouthLowerDownLeft") + g("mouthLowerDownRight")) * 0.4);
        if (name.startsWith("browDown")) return Math.max(0, w - (name.endsWith("Left") ? smile.Left : smile.Right) * 0.7);
        return w;
      });
      jaw.position.y = -2.5 * open - 0.35 * part;
      if (tongueOut) {
        tongueOut.mesh.visible = poke > 0.03;
        tongue.visible = lower.visible = !tongueOut.mesh.visible;
      }
      tongueOut?.set(poke, -5.35 - 3.1 * open - 0.95 * Math.min(1, part * 0.7 + poke * 0.4));
      if (drape) drape.morphTargetInfluences![0] = open;
      upper.position.y = 0.45 * (1 - Math.min(1, part * 3 + open * 4)); // tucked up behind closed lips
      u.uKey.value.copy(ctx.light).normalize();
      u.uSway.value.copy(sway.step(ctx.head, smooth.dt)[0]);
      const lookX = (g("eyeLookOutLeft") + g("eyeLookInRight") - g("eyeLookInLeft") - g("eyeLookOutRight")) / 2;
      const lookY = (g("eyeLookUpLeft") + g("eyeLookUpRight") - g("eyeLookDownLeft") - g("eyeLookDownRight")) / 2;
      const inner = g("browInnerUp");
      inv.copy(ctx.head).invert();
      tmp.copy(ctx.light).transformDirection(inv);
      view.set(0, 0, 1).transformDirection(inv);
      for (const e of eyes) {
        const n = e.side > 0 ? "Left" : "Right", sm = smile[n as "Left" | "Right"];
        const blink = smoothstep(g(`eyeBlink${n}`), 0.28, 0.66), wide = g(`eyeWide${n}`);
        const frown = Math.max(0, g(`browDown${n}`) - sm * 0.7), raise = Math.max(inner * 0.75, g(`browOuterUp${n}`));
        const squint = Math.min(1, g(`eyeSquint${n}`) * (0.8 - sm * 0.45) + sm * 0.55);
        const top = lerp(0.66 + wide * 0.2 + lookY * 0.1 - frown * 0.16 - squint * 0.06, -0.3, blink), bottom = lerp(0.58 - squint * 0.24, 0.35, blink);
        e.up.rotation.set(-top, 0, e.side * (frown * 0.24 - inner * 0.12) * (1 - blink));
        e.low.rotation.x = bottom;
        e.ball.rotation.set(-lookY * 0.42, lookX * 0.5, 0);
        e.ball.updateMatrix();
        e.u.uGaze.value.setFromMatrix4(e.ball.matrix);
        e.u.uLid.value = top;
        e.u.uPupil.value = 0.46 + 0.05 * wide;
        e.u.uLight.value.copy(tmp);
        e.u.uGlint.value.copy(tmp).add(view).normalize();
        e.brow.position.y = raise * 1.25 - frown * 0.75 - blink * 0.15 + sm * 0.12;
        e.brow.position.z = -raise * 0.3 + frown * 1.05; // the frowning skin bulges forward too
        e.brow.rotation.z = e.side * (frown * 0.15 - inner * 0.07);
      }
    },
  };

  avatar.settled = loadSculpt("/mystic-cam/models/person.glb").then((m) => {
    const body = (rig = new SculptRig(m)), n = m.pos.length / 3;
    const line = (x: number, y: number, z: number) => hairline(x, y, z, look);
    // Skin just outside the hair and beard sits in their shadow.
    const shade = new Float32Array(n), mouth = m.geometry.getAttribute("_mouth");
    for (let i = 0; i < n; i++) {
      const [x, y, z] = [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
      const h = line(x, y, z), b = look.beard ? beardline(x, y, z, mouth.getX(i), look.beard) : -9;
      const brim = look.cap ? 0.75 * smoothstep(y, 5.2, 8.6) * smoothstep(z, 0, 5) : 0;
      shade[i] = Math.max(brim, h > 0 ? 1 : Math.exp(h / 1.1), b > 0 ? 0.8 : 0.6 * Math.exp(b / 0.45));
    }
    const face = new THREE.BufferGeometry();
    face.setIndex(m.index.clone());
    face.setAttribute("position", body.position);
    face.setAttribute("normal", body.normal);
    face.setAttribute("rest", new THREE.BufferAttribute(m.pos, 3));
    face.setAttribute("_zone", m.geometry.getAttribute("_zone"));
    face.setAttribute("_shade", new THREE.BufferAttribute(shade, 1));
    const shell = hairMaterial(look, u, true);
    const parts = [
      new THREE.Mesh(face, skinMaterial(look, u)),
      new THREE.Mesh(growth(m, body, line, look.style === "afro" ? 2.6 : look.fade ? 0.45 : 0.7, look.style === "afro" ? 0.95 : 0.8), shell),
    ];
    if (look.style !== "cropped") parts.push(new THREE.Mesh(hairLocks(look.style), hairMaterial(look, u, false)));
    if (look.beard) parts.push(new THREE.Mesh(growth(m, body, (x, y, z, lip) => beardline(x, y, z, lip, look.beard!), look.beard === "moustache" ? 1.25 : 0.62, 1.1), shell));
    parts.forEach((p) => { p.frustumCulled = false; root.add(p); });

    const front = frontOf(m);
    // Brows lie on the face as thick, tapering strokes.
    for (const e of eyes) {
      const b = new LockBuilder(3), at = (x: number, y: number) => new THREE.Vector3(x * e.side, y, front(x, y) + 0.12);
      b.add({ path: [at(1.6, 5.95), at(3.1, 6.35), at(4.8, 6.35), at(6.5, 5.45)], r: look.brows.thick, flat: 0.62, taper: 0.55 }, 20, 12);
      const mat = hairMaterial({ ...look, hair: browColour }, u, false);
      e.brow.add(new THREE.Mesh(b.build(), mat));
    }
    if (look.glasses) {
      const g = glasses(look.glasses, front);
      if (look.mask) g.position.z = 0.7; // resting on the cloth
      root.add(g);
    }
    if (look.cap) root.add(baseballCap(look.cap.colour, look.cap.badge));
    if (look.mask) {
      // Cut to this person's own face shape.
      body.pose((name) => look.shape[name] ?? 0);
      const worn = clothMask(body.position.array as Float32Array, look.mask);
      drape = worn.cloth;
      root.add(worn.group);
    }
    if (look.hoops) for (const s of [1, -1]) {
      const h = new THREE.Mesh(new THREE.TorusGeometry(look.hoops.size, look.hoops.tube, 16, 64), new THREE.MeshPhysicalMaterial({ color: look.hoops.colour, metalness: 1, roughness: 0.22 }));
      h.position.set(s * (look.style === "braids" ? 10.9 : 10.2), -1.9 - look.hoops.size, look.style === "braids" ? -0.2 : -1.7);
      h.rotation.y = 0.5 * s;
      root.add(h);
    }
    if (look.studs) for (const s of [1, -1]) {
      const d = new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 14), new THREE.MeshPhysicalMaterial({ color: look.studs, metalness: 1, roughness: 0.2 }));
      d.position.set(s * 10.45, -1.35, -1.5);
      root.add(d);
    }
    avatar.ready = true;
  });
  return avatar;
}

function glasses(o: NonNullable<Look["glasses"]>, front: (x: number, y: number) => number) {
  const g = new THREE.Group(), z = Math.max(front(0, 1.6), front(3.75, 2.4), front(6.4, 2.4)) + 1.0;
  const mat = new THREE.MeshPhysicalMaterial({ color: o.colour, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const k = (o.thick ?? 0.27) / 0.27;
  const tube = (pts: THREE.Vector3[], r: number, closed = false) => g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed), closed ? 96 : 32, r * k, 14, closed), mat));
  const bend = (x: number) => z - 0.028 * x * x;
  for (const s of [1, -1]) {
    const pts: THREE.Vector3[] = [], p = o.round ? 2.3 : o.thick ? 2.9 : 4.2;
    for (let k = 0; k < 28; k++) {
      const a = (k / 28) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), q = (Math.abs(c) ** p + Math.abs(n) ** p) ** (-1 / p);
      const x = s * 3.85 + c * q * (o.round ? 3.0 : 3.15);
      pts.push(new THREE.Vector3(x, 2.25 + n * q * (o.round ? 2.95 : o.thick ? 2.75 : 2.4), bend(x)));
    }
    tube(pts, 0.27, true);
    tube([new THREE.Vector3(s * 6.8, 3.0, bend(6.8)), new THREE.Vector3(s * 9.2, 3.0, 4.6), new THREE.Vector3(s * 10.5, 2.7, 0), new THREE.Vector3(s * 10.6, 2.4, -4)], 0.24);
  }
  tube([new THREE.Vector3(-0.95, 2.6, bend(0.9)), new THREE.Vector3(0, 3.0, bend(0) + 0.15), new THREE.Vector3(0.95, 2.6, bend(0.9))], 0.24);
  return g;
}

export const PEOPLE: Record<string, () => Avatar> = Object.fromEntries(Object.entries(CAST).map(([id, look]) => [id, () => person(look)]));
