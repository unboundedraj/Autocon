// The robot: an enamel shell (scripts/build-robot.mjs) with camera-lens eyes, metal lids, sliding
// brows, a mouth drawn in light behind a glass panel, cheek lamps and a sprung antenna.
import * as THREE from "three";
import type { Avatar } from "./avatars";
import { ShapeSmoother } from "./glb";
import { SculptRig, TipSprings, lidGeometry, loadSculpt } from "./sculpt";

const EYE = new THREE.Vector3(4.6, 3.3, 6.9), EYE_R = 2.98, EYE_TURN = 0.2; // must match the build script
const TEAL = "#0f8f92", CORAL = "#f0563f", BRASS = "#d9a24a", CREAM = "#efe9dc", GOLD = "#ff9d1f";
const ANTENNA = new THREE.Vector3(0, 15.0, -2.7), ANTENNA_H = 7.4;

const enamel = (color: string, o: THREE.MeshPhysicalMaterialParameters = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.08, ...o });
const brass = () => new THREE.MeshPhysicalMaterial({ color: BRASS, metalness: 1, roughness: 0.3, clearcoat: 0.3 });

/** Helmet, faceplate, seams and mouth, told apart by resting position so every edge stays sharp. */
function shellMaterial(u: Record<string, THREE.IUniform>) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.08 });
  m.userData.glows = true;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 _zone;\nattribute vec3 rest;\nvarying vec4 vZone;\nvarying vec3 vRest;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvZone = _zone;\nvRest = rest;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec4 vZone;
varying vec3 vRest;
uniform vec3 uTeal, uCream, uCoral, uGold;
uniform vec4 uMouth; // open, smile, frown, pucker
uniform vec2 uCheer; // how brightly each cheek lamp shines
float gLamp, gGlass, gSocket;
float gPlate, gHeight, gSeam, gRivet;
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(0.0, 1.0, 57.0, 58.0) + dot(i, vec3(1.0, 57.0, 113.0))) * 43758.5453);
  vec4 k = fract(sin(vec4(113.0, 114.0, 170.0, 171.0) + dot(i, vec3(1.0, 57.0, 113.0))) * 43758.5453);
  vec4 z = mix(h, k, f.z); vec2 y = mix(z.xy, z.zw, f.y); return mix(y.x, y.y, f.x);
}
/** A groove around a line, as depth in cm. */
float groove(float d, float w) { float s = max(w, fwidth(d) * 0.9); return exp(-d * d / (s * s)) * min(1.0, w / s + 0.25); }
void panels() {
  vec2 q = vec2(vRest.x / 8.5, (vRest.y + 0.35) / (vRest.y > -0.35 ? 8.7 : 9.3));
  float r = pow(pow(abs(q.x), 3.2) + pow(abs(q.y), 3.2), 1.0 / 3.2);
  float d = (r - 1.0) * 8.6, front = step(0.0, vRest.z);        // cm from the edge of the faceplate
  float px = fwidth(d) + 0.01;
  gPlate = smoothstep(px, -px, d) * front;
  float stripe = abs(vRest.x) - 1.5, shell = vRest.z + 3.6;
  float out1 = 1.0 - gPlate;
  float seams = max(groove(d, 0.13) * front, out1 * max(groove(stripe, 0.10) * 0.6, groove(shell, 0.13) * step(0.0, stripe)));
  // Cheek lamps: discs let into the face
  float lamp = length((vRest.xy - vec2(sign(vRest.x) * 6.75, -2.55)) * vec2(1.12, 1.0)) - 0.95;
  gLamp = smoothstep(0.02 + fwidth(lamp), 0.0, lamp) * front;
  seams = max(seams, groove(lamp - 0.08, 0.09) * front * 0.85);
  gSeam = seams;
  // Rivets around the faceplate
  float n = 18.0, a = (floor(atan(q.y, q.x) / 6.2832 * n) + 0.5) * 6.2832 / n;
  vec2 dir = vec2(cos(a), sin(a));
  dir *= 1.1 / pow(pow(abs(dir.x), 3.2) + pow(abs(dir.y), 3.2), 1.0 / 3.2);
  float rv = length((q - dir) * vec2(8.5, vRest.y > -0.35 ? 8.7 : 9.3));
  gRivet = smoothstep(0.32, 0.25, rv) * front * step(0.4, stripe);
  gHeight = -0.13 * seams + 0.07 * sqrt(max(0.0, 1.0 - rv * rv / 0.1)) * gRivet - 0.10 * smoothstep(0.0, -0.5, d) * front;
  // Glass mouth panel, sunk into the face
  vec2 b = abs(vRest.xy - vec2(0.0, -5.35)) - vec2(4.75, 2.25) + 2.1;
  float glass = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0) - 2.1;
  gGlass = smoothstep(fwidth(glass), 0.0, glass) * front;
  float lip = groove(glass - 0.1, 0.10) * front;
  gSeam = max(gSeam, lip);
  gHeight += -0.06 * lip - 0.08 * smoothstep(0.1, -0.1, glass) * front;
  vec3 e = vec3(abs(vRest.x), vRest.yz) - vec3(4.6, 3.3, 6.9);
  gSocket = smoothstep(3.5, 3.4, length(vec2(e.x * 0.980 - e.z * 0.199, e.y))) * step(-1.5, e.z);
  // Panel relief fades out before it gets finer than a pixel.
  gHeight *= smoothstep(0.16, 0.05, fwidth(d));
}
/** The mouth as light: a line that bends into a smile and opens as you talk. x: the line, y: the inside, z: the tongue. */
vec3 mouth(vec2 m) {
  float w = 3.05 * (1.0 + 0.22 * uMouth.y) * (1.0 - 0.52 * uMouth.w), x = m.x / w, cx = clamp(x, -1.0, 1.0);
  float mid = (1.05 * uMouth.y - 1.0 * uMouth.z) * (cx * cx - 0.42) - 0.12 * uMouth.x;
  float tall = uMouth.x * 1.35 + 0.35 * uMouth.w;
  // Smiles open downward, like a bowl
  mid -= tall * 0.35 * uMouth.y * (1.0 - cx * cx);
  float y = m.y - mid, d = length(vec2(max(abs(m.x) - w, 0.0), y));
  float inside = 0.0;
  // Barely parted lips are one swelling line; wider, they become an outline.
  float slim = length(vec2(max(abs(m.x) - w, 0.0), max(0.0, abs(y) - tall * sqrt(max(0.0, 1.0 - cx * cx)) * 0.6)));
  float apart = smoothstep(0.35, 0.6, tall);
  d = slim;
  if (apart > 0.0) { // an ellipse bent along the smile
    vec2 r = vec2(w, tall), q = vec2(m.x, y);
    float k = length(q / r), sd = k * (k - 1.0) / max(length(q / (r * r)), 1e-4);
    inside = -sd;
    d = abs(sd);
  }
  float line = mix(smoothstep(0.23, 0.15, slim), smoothstep(0.23, 0.15, d), apart);
  float tongue = smoothstep(0.1, -0.1, length((m - vec2(0.0, mid - tall * 1.05)) / vec2(w * 0.55, max(tall * 0.95, 0.01))) - 1.0);
  float in_ = smoothstep(0.0, 0.15, inside) * apart;
  return vec3(line, in_, tongue * in_);
}
vec3 dent(vec3 p, vec3 n, float h) {
  vec3 sx = dFdx(p), sy = dFdy(p), r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1);
  return normalize(abs(det) * n - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}`)
      .replace("#include <map_fragment>", `
panels();
float stripeOn = smoothstep(0.03, -0.03, abs(vRest.x) - 1.5) * (1.0 - gPlate) * step(-1.0, vRest.y);
vec3 paint = mix(uTeal, uCoral, stripeOn);
// Enamel worn thin along the seams, and faint speckle in the paint.
float grit = n3(vRest * 4.0);
float wear = smoothstep(0.55, 0.9, grit + gSeam * 0.25) * smoothstep(0.02, 0.4, gSeam) * (1.0 - gPlate);
paint = mix(paint * (0.96 + 0.08 * grit), vec3(0.45, 0.50, 0.48), wear * 0.3);
vec3 soft = uCream;
soft = mix(soft, uCoral, gLamp);
vec3 col = mix(paint, soft, gPlate);
col = mix(col, vec3(0.62, 0.42, 0.16), gRivet);
col = mix(col, vec3(0.012, 0.014, 0.02), max(gGlass, gSocket));
col *= 1.0 - 0.8 * gSeam * (1.0 - wear);
diffuseColor.rgb = col * vZone.z * mix(1.0, vZone.z, 0.5);`)
      .replace("#include <roughnessmap_fragment>", `float roughnessFactor = roughness;
roughnessFactor = mix(roughnessFactor, 0.5, gPlate * (1.0 - gLamp * 0.7));
roughnessFactor += 0.10 * (grit - 0.5) + 0.15 * wear;
roughnessFactor = mix(roughnessFactor, 0.12, gGlass);
roughnessFactor = mix(roughnessFactor, 0.85, gSocket);`)
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = gRivet * (1.0 - gGlass) * (1.0 - gSocket);")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = dent(-vViewPosition, normal, gHeight);")
      .replace("#include <clearcoat_normal_fragment_maps>", "#include <clearcoat_normal_fragment_maps>\n#ifdef USE_CLEARCOAT\nclearcoatNormal = normal;\n#endif")
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
// Lacquered helmet, satin face, polished glass and lamps.
material.clearcoat *= max(max(mix(1.0, 0.45, gPlate) * (1.0 - gSeam) * (1.0 - wear), gGlass), gLamp) * (1.0 - gSocket) * (1.0 - 0.9 * gSeam);
material.clearcoatRoughness += 0.08 * smoothstep(0.55, 0.8, grit);
`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
// Drawn a little way behind the glass, so it shifts as the head turns.
vec3 sight = normalize(vViewPosition);
vec3 lit = mouth(vRest.xy - vec2(0.0, -5.35) - (sight.xy - normal.xy) * 0.3);
totalEmissiveRadiance += gGlass * (uGold * (lit.x * 0.95 + lit.y * 0.10) + uCoral * lit.z * (1.0 - lit.x) * 0.55);
totalEmissiveRadiance += uCoral * gLamp * (vRest.x > 0.0 ? uCheer.x : uCheer.y) * 0.55;`);
  };
  return m;
}

function lensMaterial(u: Record<string, THREE.IUniform>) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.02 });
  m.userData.glows = true;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vEye;\nvarying vec3 vToCam;\nvarying vec3 vHead;\nuniform mat3 uGaze;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vEye = position;
vToCam = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz - position;
vHead = uGaze * position;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vEye; varying vec3 vToCam; varying vec3 vHead;\nuniform vec3 uGlint, uGold, uCoral; uniform float uLid, uPupil, uPower;")
      .replace("#include <map_fragment>", `
vec3 p = normalize(vEye), eyeV = normalize(vToCam), r = refract(-eyeV, p, 0.72);
// Parts at different depths behind the glass slide past each other as you turn.
vec2 q1 = p.xy + r.xy * ((0.50 - p.z) / min(r.z, -0.15)), q2 = p.xy + r.xy * ((0.18 - p.z) / min(r.z, -0.15));
float d1 = length(q1), d2 = length(q2), a = atan(q1.y, q1.x);
float fw = fwidth(d1) + 0.004;
float blades = 0.72 + 0.28 * smoothstep(-0.35, 0.35, sin(a * 24.0 + d1 * 9.0));
float iris = smoothstep(uPupil - fw, uPupil + fw, d1) * smoothstep(0.80 + fw, 0.80 - fw, d1);
float rim = smoothstep(0.035, 0.012, abs(d1 - 0.88));
vec3 glowing = uGold * iris * blades * mix(1.05, 0.5, smoothstep(uPupil, 0.80, d1)) + mix(uGold, vec3(1.0), 0.35) * smoothstep(0.05, 0.0, abs(d1 - uPupil - 0.035)) * 0.55;
glowing += uCoral * rim * 0.55;
// The barrel of the lens, stepping down into the dark.
vec3 deep = vec3(0.012, 0.018, 0.028) + vec3(0.035, 0.045, 0.06) * smoothstep(0.43, 0.48, abs(fract(d2 * 6.0) - 0.5)) * smoothstep(0.1, 0.5, d2);
vec3 hp = normalize(vHead);
float lidAt = atan(hp.y, max(hp.z, 0.02)), shade = mix(0.3, 1.0, smoothstep(0.0, 0.45, uLid - lidAt));
diffuseColor.rgb = deep + uGold * iris * blades * blades * mix(0.95, 0.5, smoothstep(uPupil, 0.80, d1)) + uCoral * rim * 0.4;`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
totalEmissiveRadiance += glowing * uPower * shade * step(0.0, p.z);
float spot = smoothstep(0.976, 0.982, dot(hp, uGlint)) * smoothstep(0.0, 0.08, uLid - lidAt);
totalEmissiveRadiance += vec3(1.0, 0.98, 0.95) * spot;`);
  };
  return m;
}

export function robot(): Avatar {
  const root = new THREE.Group(), smooth = new ShapeSmoother();
  const col = (c: string) => ({ value: new THREE.Color(c) });
  const shellU = { uTeal: col(TEAL), uCream: col(CREAM), uCoral: col(CORAL), uGold: col(GOLD), uMouth: { value: new THREE.Vector4() }, uCheer: { value: new THREE.Vector2() } };
  let rig: SculptRig | null = null;

  // ---- eyes: glass, metal lids, brass bezel
  const eyes = [1, -1].map((side) => {
    const g = new THREE.Group();
    g.position.set(EYE.x * side, EYE.y, EYE.z);
    g.rotation.y = side * EYE_TURN;
    const u = { uGaze: { value: new THREE.Matrix3() }, uGlint: { value: new THREE.Vector3(0, 0, 1) }, uLid: { value: 1 }, uPupil: { value: 0.4 }, uPower: { value: 1 }, uGold: col(GOLD), uCoral: col(CORAL) };
    const ball = new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 64, 48), lensMaterial(u));
    const lidMat = () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.1, side: THREE.DoubleSide });
    const up = new THREE.Mesh(lidGeometry(true, EYE_R, TEAL, "#2a2320"), lidMat()), low = new THREE.Mesh(lidGeometry(false, EYE_R, TEAL, "#2a2320"), lidMat());
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.40, 24, 96), brass());
    bezel.position.z = 1.78;
    const gasket = new THREE.Mesh(new THREE.TorusGeometry(3.66, 0.16, 16, 96), new THREE.MeshStandardMaterial({ color: "#231c1b", roughness: 0.8 }));
    gasket.position.z = 1.8;
    g.add(ball, up, low, bezel, gasket);
    root.add(g);
    // Brow: a coral bar that slides and tilts on the face
    const curve = new THREE.CatmullRomCurve3([-2.2, -1.1, 0, 1.1, 2.2].map((x) => new THREE.Vector3(x, -0.13 * x * x * 0.55, -0.055 * x * x)));
    const brow = new THREE.Group();
    const bar = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.42, 20), enamel(CORAL));
    brow.add(bar);
    for (const e of [0, 1]) { const cap = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 16), bar.material); cap.position.copy(curve.getPoint(e)); brow.add(cap); }
    brow.position.set(side * 4.8, 8.35, 8.35);
    brow.rotation.y = side * 0.2;
    root.add(brow);
    return { side, u, ball, up, low, brow };
  });

  // ---- ear discs, turned on a lathe
  const ring = (pts: [number, number][], mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), 72), mat);
    m.rotation.z = -Math.PI / 2;
    return m;
  };
  for (const s of [1, -1]) {
    const ear = new THREE.Group();
    ear.add(
      ring([[4.1, -1.2], [4.1, 0.15], [4.0, 0.32], [3.8, 0.4], [3.3, 0.4]], new THREE.MeshStandardMaterial({ color: "#2a2322", roughness: 0.7 })),
      ring([[3.55, -0.5], [3.55, 1.0], [3.42, 1.22], [3.2, 1.3], [2.5, 1.3], [2.36, 1.22], [2.28, 1.0], [2.28, 0.6]], enamel(CORAL)),
      ring([[2.3, 0.62], [1.7, 0.62], [1.6, 0.7], [1.55, 1.25], [1.42, 1.45], [1.2, 1.52], [0.35, 1.52], [0, 1.4]], brass()),
    );
    ear.position.set(s * 10.75, 1.6, -3.6);
    ear.scale.x = s;
    if (s < 0) ear.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.side = THREE.DoubleSide; });
    root.add(ear);
  }

  // ---- antenna: collar, spring, rod, lamp
  const collar = new THREE.Mesh(new THREE.LatheGeometry([[1.7, -0.8], [1.7, 0.1], [1.55, 0.35], [1.2, 0.5], [0.7, 0.55], [0, 0.55]].map(([r, h]) => new THREE.Vector2(r, h)), 48), brass());
  collar.position.copy(ANTENNA);
  const mast = new THREE.Group();
  mast.position.copy(ANTENNA);
  class Helix extends THREE.Curve<THREE.Vector3> {
    getPoint(t: number, out = new THREE.Vector3()) { const a = t * Math.PI * 12; return out.set(Math.cos(a) * 0.52, 0.45 + t * 2.3, Math.sin(a) * 0.52); }
  }
  mast.add(new THREE.Mesh(new THREE.TubeGeometry(new Helix(), 220, 0.13, 8), new THREE.MeshStandardMaterial({ color: "#c9ccd2", metalness: 1, roughness: 0.25 })));
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 3.6, 20), enamel(TEAL));
  rod.position.y = 4.3;
  const lamp = new THREE.MeshPhysicalMaterial({ color: "#ff9a2e", emissive: GOLD, emissiveIntensity: 0.8, roughness: 0.25, clearcoat: 1 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.15, 40, 28), lamp);
  bulb.position.y = ANTENNA_H - 0.35;
  const cup = new THREE.Mesh(new THREE.LatheGeometry([[0, -0.2], [0.75, -0.1], [0.98, 0.3], [1.0, 0.55], [0.85, 0.6]].map(([r, h]) => new THREE.Vector2(r, h)), 40), brass());
  cup.position.y = 5.95;
  mast.add(rod, bulb, cup);
  root.add(collar, mast);

  const sway = new TipSprings([ANTENNA.clone().setY(ANTENNA.y + ANTENNA_H)], 210, 5.5, 0.7, 3.2);
  const tmp = new THREE.Vector3(), view = new THREE.Vector3(), inv = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);

  const avatar: Avatar = {
    root,
    ready: false,
    update: (_e, t, ctx) => {
      const s = smooth.next(ctx.shapes, t);
      const g = (k: string) => s.get(k) ?? 0;
      const jaw = Math.min(1, g("jawOpen") * 1.3);
      rig?.pose((name) => {
        const w = g(name);
        if (name === "jawOpen") return jaw;
        if (name === "mouthPucker") return Math.max(w, g("mouthFunnel") * 0.8);
        return w;
      });
      shellU.uCheer.value.set(g("mouthSmileLeft"), g("mouthSmileRight"));
      const lookX = (g("eyeLookOutLeft") + g("eyeLookInRight") - g("eyeLookInLeft") - g("eyeLookOutRight")) / 2;
      const lookY = (g("eyeLookUpLeft") + g("eyeLookUpRight") - g("eyeLookDownLeft") - g("eyeLookDownRight")) / 2;
      const inner = g("browInnerUp"), happy = (g("mouthSmileLeft") + g("mouthSmileRight")) / 2, sad = (g("mouthFrownLeft") + g("mouthFrownRight")) / 2;
      shellU.uMouth.value.set(jaw, Math.max(0, 0.42 + 0.75 * happy - sad), Math.max(0, sad - 0.3 * happy), Math.max(g("mouthPucker"), g("mouthFunnel")));
      for (const e of eyes) {
        const n = e.side > 0 ? "Left" : "Right";
        const blink = THREE.MathUtils.smoothstep(g(`eyeBlink${n}`), 0.28, 0.66), smile = g(`mouthSmile${n}`), wide = g(`eyeWide${n}`);
        const frown = Math.max(0, g(`browDown${n}`) - smile * 0.7), raise = Math.max(inner * 0.8, g(`browOuterUp${n}`));
        const squint = Math.min(1, g(`eyeSquint${n}`) * (0.8 - smile * 0.45) + smile * 0.5);
        const top = THREE.MathUtils.lerp(0.72 + wide * 0.32 + lookY * 0.1 - frown * 0.2 - squint * 0.08, -0.2, blink);
        const bottom = THREE.MathUtils.lerp(0.86 - squint * 0.42, 0.26, blink);
        e.up.rotation.set(-top, 0, e.side * (frown * 0.6 - inner * 0.16) * (1 - blink));
        e.low.rotation.x = bottom;
        e.ball.rotation.set(-lookY * 0.42, lookX * 0.5, 0);
        e.ball.updateMatrix();
        e.u.uGaze.value.setFromMatrix4(e.ball.matrix);
        e.u.uLid.value = top;
        e.u.uPupil.value = 0.46 + 0.05 * wide - 0.04 * squint;
        e.u.uPower.value = 0.20 + 0.08 * smile;
        e.brow.position.y = 8.35 + raise * 1.5 - frown * 0.95 - blink * 0.25;
        e.brow.rotation.z = e.side * (frown * 0.6 - inner * 0.22) - e.side * 0.05;
        inv.copy(ctx.head).invert();
        tmp.copy(ctx.light).transformDirection(inv);
        view.set(0, 0, 1).transformDirection(inv);
        e.u.uGlint.value.copy(tmp).add(view).normalize();
      }
      const d = sway.step(ctx.head, smooth.dt)[0];
      mast.quaternion.copy(turn.setFromUnitVectors(up, tmp.set(d.x, ANTENNA_H, d.z).normalize()));
      lamp.emissiveIntensity = 0.75 + 0.25 * Math.sin(t * 2.4) + jaw * 0.5;
    },
  };
  avatar.settled = loadSculpt("/mystic-cam/models/robot.glb").then((m) => {
    rig = new SculptRig(m);
    const geo = new THREE.BufferGeometry();
    geo.setIndex(m.index.clone());
    geo.setAttribute("position", rig.position);
    geo.setAttribute("normal", rig.normal);
    geo.setAttribute("rest", new THREE.BufferAttribute(m.pos, 3));
    geo.setAttribute("_zone", m.geometry.getAttribute("_zone"));
    const shell = new THREE.Mesh(geo, shellMaterial(shellU));
    shell.frustumCulled = false;
    root.add(shell);
    avatar.ready = true;
  });
  return avatar;
}
