// Rigid head-tracked headwear: the privacy hood and full helmets.
// Canonical face space: centimetres, +y up, +z toward the camera,
// nose tip ≈ (0, -1.1, 7.5), forehead ≈ (0, 8.3, 4.5), chin ≈ (0, -9.4, 4.3), face sides ≈ (±7.7, 0.7, -2.4).
import * as THREE from "three";

/**
 * Hood covering hair, ears and the sides of the head. It's an ellipsoid shell with
 * the front cut away; the face mask fills the opening and the shell overlaps its edges.
 */
export function buildHood(material: THREE.Material): THREE.Object3D {
  const src = new THREE.SphereGeometry(1, 64, 48);
  // Wide enough to cover the ears, tall enough to cover hair above the crown.
  const scale = new THREE.Vector3(10.4, 13.8, 11.6);
  const center = new THREE.Vector3(0, 3.2, -3.6);
  const pos = src.getAttribute("position");
  const world = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).multiply(scale).add(center);
  const idx = src.getIndex()!;
  const keep: number[] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    // Drop the front of the shell (where the face is), and the very bottom.
    const front = [a, b, c].some((v) => world(v).z > 2.4 && world(v).y > -8.5 && world(v).y < 10.5);
    const bottom = [a, b, c].every((v) => world(v).y < -10.2);
    if (!front && !bottom) keep.push(a, b, c);
  }
  src.setIndex(keep);
  src.computeVertexNormals();
  const mesh = new THREE.Mesh(src, material);
  mesh.scale.copy(scale);
  mesh.position.copy(center);
  // Inside is visible through the opening at the edges.
  if ("side" in material) (material as THREE.Material).side = THREE.DoubleSide;
  return mesh;
}

const glossy = (color: THREE.ColorRepresentation, o: THREE.MeshPhysicalMaterialParameters = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, ...o });

/** Front section of a sphere (centred on +z). */
function visorShell(r: number, width: number, top: number, height: number, mat: THREE.Material) {
  return new THREE.Mesh(new THREE.SphereGeometry(r, 64, 48, Math.PI / 2 - width / 2, width, top, height), mat);
}

function astronaut(): THREE.Object3D {
  const root = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(13.1, 64, 48), glossy("#f4f4f5", { roughness: 0.35 }));
  // Opaque mirrored gold visor: reflects the room, shows nothing behind it.
  const visor = visorShell(13.45, 2.1, 0.62, 1.5, new THREE.MeshStandardMaterial({ color: "#e8b44c", metalness: 1, roughness: 0.04, envMapIntensity: 2.2 }));
  const rim = new THREE.Mesh(new THREE.TorusGeometry(13.3, 0.55, 12, 96, Math.PI * 1.15), glossy("#d4d4d8"));
  rim.rotation.set(0, 0, Math.PI / 2 + Math.PI * 0.575);
  rim.position.z = 0.4;
  rim.scale.set(1, 1, 0.3);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 10.5, 3.2, 64, 1, true), glossy("#9ca3af", { metalness: 0.6 }));
  ring.position.y = -12.2;
  ring.material.side = THREE.DoubleSide;
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.2, 1.4), glossy("#27272a"));
  lamp.position.set(9.4, 7.8, 3.2);
  lamp.rotation.z = -0.5;
  root.add(shell, visor, rim, ring, lamp);
  root.position.set(0, 2.0, -2.0);
  return root;
}

function rider(): THREE.Object3D {
  const root = new THREE.Group();
  const shellMat = glossy("#b91c1c", { roughness: 0.22 });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), shellMat);
  shell.scale.set(12.2, 13.4, 13.6);
  const chin = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.4), shellMat);
  chin.scale.set(11.6, 12.6, 14.4);
  chin.position.set(0, -0.6, 0.8);
  // Smoked opaque visor
  // Smoked visor across the eyes; the opaque shell and chin bar cover everything else.
  const visor = visorShell(14.3, 1.7, 1.12, 0.62, new THREE.MeshPhysicalMaterial({ color: "#0b0f19", metalness: 0.6, roughness: 0.05, clearcoat: 1, envMapIntensity: 1.8 }));
  visor.scale.set(0.88, 0.97, 1);
  const stripe = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32, Math.PI / 2 - 0.12, 0.24, 0, Math.PI * 0.62), glossy("#f8fafc"));
  stripe.scale.set(12.3, 13.5, 13.7);
  root.add(shell, chin, visor, stripe);
  root.position.set(0, 1.2, -2.6);
  return root;
}

export const HELMETS: Record<string, () => THREE.Object3D> = { astronaut, rider };
