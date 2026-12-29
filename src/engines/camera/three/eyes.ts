// Eyes that look back: an iris lying behind a clear cornea, a dark ring around it, the shadow of the
// upper lid, and a single clean highlight.
import * as THREE from "three";

type Rgb = readonly [number, number, number];
export type EyeLook = {
  /** Linear colours: the white, the iris near the pupil and at its edge, and the flecks between. */
  white: Rgb; inner: Rgb; outer: Rgb; fleck: Rgb;
  /** Iris radius as a share of the eyeball's. */
  size: number;
  /** Size of the highlight, as the cosine of its angle. */
  glint: number;
};
export const FOX_EYES: EyeLook = { white: [0.86, 0.8, 0.72], inner: [0.85, 0.36, 0.035], outer: [0.26, 0.07, 0.01], fleck: [0.95, 0.56, 0.12], size: 0.84, glint: 0.978 };

export function eyeMaterial(u: Record<string, THREE.IUniform>, look: EyeLook) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.02 });
  const v = (c: readonly number[]) => `vec3(${c.map((x) => x.toFixed(4)).join(", ")})`;
  m.customProgramCacheKey = () => `eye ${JSON.stringify(look)}`; // the colours are written into the shader
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vEye;\nvarying vec3 vToCam;\nvarying vec3 vHead;\nuniform mat3 uGaze;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vEye = position;
vToCam = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz - position;
vHead = uGaze * position;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vEye; varying vec3 vToCam; varying vec3 vHead;
uniform vec3 uLight; uniform float uLid; uniform vec3 uGlint; uniform float uPupil;
float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
float fibres(float a, float n) { float x = a * n, i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(mod(i, n * 6.2832)), h1(mod(i + 1.0, n * 6.2832)), f); }
const float IRIS = ${look.size.toFixed(3)};`)
      .replace("#include <map_fragment>", `
vec3 p = normalize(vEye), eyeV = normalize(vToCam);
vec3 white = ${v(look.white)} * (1.0 - 0.45 * smoothstep(0.55, 1.0, length(p.xy)));
// Look through the cornea at an iris lying behind it.
vec3 r = refract(-eyeV, p, 0.76);
vec2 q = p.xy + r.xy * ((0.42 - p.z) / min(r.z, -0.15));
float d = length(q) / IRIS, a = atan(q.y, q.x);
float f1 = fibres(a + 3.1416, 26.0), f2 = fibres(a + 3.1416, 61.0);
vec3 amber = mix(${v(look.inner)}, ${v(look.outer)}, smoothstep(0.35, 1.0, d + (f1 - 0.5) * 0.28));
amber *= 0.62 + 0.75 * mix(f1, f2, 0.55);
amber = mix(amber, ${v(look.fleck)}, 0.45 * smoothstep(0.17, 0.0, abs(d - 0.52 - f1 * 0.10)));   // collarette
amber *= 1.0 + 1.35 * max(0.0, dot(q / IRIS, -uLight.xy)) * smoothstep(1.0, 0.45, d);                  // light pooling opposite the key
float pup = length(q / vec2(0.92, 1.0)) / IRIS;
vec3 iris = mix(vec3(0.006, 0.004, 0.004), amber, smoothstep(uPupil, uPupil + 0.05, pup));
iris *= mix(1.0, 0.10, smoothstep(0.80, 0.98, d));                                                      // dark ring
float inIris = smoothstep(IRIS + 0.015, IRIS - 0.02, length(p.xy)) * step(0.0, p.z);
diffuseColor.rgb = mix(white, iris, inIris);
// Soft shadow of the upper lid.
vec3 hp = normalize(vHead);
float lidAt = atan(hp.y, max(hp.z, 0.02));
diffuseColor.rgb *= mix(0.22, 1.0, smoothstep(0.02, 0.50, uLid - lidAt));`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * inIris * 0.12;
float spot = smoothstep(${look.glint.toFixed(4)}, ${(look.glint + 0.006).toFixed(4)}, dot(hp, uGlint)) * smoothstep(0.0, 0.08, uLid - lidAt);
totalEmissiveRadiance += vec3(1.0, 0.98, 0.95) * spot;`);
  };
  return m;
}
