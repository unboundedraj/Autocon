// The privacy hood: rigid head-tracked headwear covering hair and ears.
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
