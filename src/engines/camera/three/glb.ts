// Characters from GLB files, driven by MediaPipe's face blendshapes through the 52 ARKit names.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Avatar, AvatarContext } from "./avatars";

/** "eyeBlink_L", "EyeBlinkLeft" and "eyeBlinkLeft" are the same shape. */
export const shapeKey = (name: string) =>
  name.replace(/^.*[.:]/, "").replace(/_?L$/, "Left").replace(/_?R$/, "Right").replace(/_/g, "").replace(/^./, (c) => c.toLowerCase());

/** Frame-rate independent easing toward the tracked expression. */
export class ShapeSmoother {
  private v = new Map<string, number>();
  private last = -1;
  dt = 0;
  next(shapes: ReadonlyMap<string, number>, t: number): ReadonlyMap<string, number> {
    this.dt = this.last < 0 ? 0 : Math.min(0.1, Math.max(0, t - this.last));
    const first = this.last < 0;
    this.last = t;
    // Shapes that stop being reported relax too.
    for (const k of new Set([...shapes.keys(), ...this.v.keys()])) {
      const x = shapes.get(k) ?? 0, now = this.v.get(k) ?? 0;
      // Eyelids are quick; everything else is a little softer.
      const a = first ? 1 : 1 - Math.exp(-this.dt * (k.startsWith("eyeBlink") ? 32 : 18));
      this.v.set(k, now + (x - now) * a);
    }
    return this.v;
  }
}

/**
 * A model whose meshes carry ARKit-named morph targets, e.g. from Blender (MPFB with "Faceunits 01").
 * It must enclose the wearer's head. `matrix` maps the model into head space: centimetres,
 * +y up, +z toward the camera, origin near the middle of the face (chin ≈ y -9.4, forehead ≈ y 8.3).
 */
export function glbAvatar(url: string, matrix = new THREE.Matrix4()): Avatar {
  const root = new THREE.Group(), smooth = new ShapeSmoother();
  const parts: { mesh: THREE.Mesh; targets: [string, number][] }[] = [];
  const avatar: Avatar = {
    root,
    ready: false,
    update: (_e, t, ctx: AvatarContext) => {
      const s = smooth.next(ctx.shapes, t);
      for (const p of parts) for (const [name, i] of p.targets) p.mesh.morphTargetInfluences![i] = s.get(name) ?? 0;
    },
  };
  avatar.settled = new GLTFLoader().loadAsync(url).then((g) => {
    g.scene.applyMatrix4(matrix);
    g.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.frustumCulled = false;
      if (mesh.morphTargetDictionary) parts.push({ mesh, targets: Object.entries(mesh.morphTargetDictionary).map(([n, i]) => [shapeKey(n), i]) });
    });
    root.add(g.scene);
    avatar.ready = true;
  });
  return avatar;
}
