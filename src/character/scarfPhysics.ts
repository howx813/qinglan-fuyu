import * as THREE from 'three';
import { PALETTE } from '../config/palette';

/**
 * 12-node real-time Verlet cloth ribbon for A-Yuan's signature vermilion scarf.
 * Responds organically to running speed, jumping, gliding slipstream, and ambient island gusts.
 */
export class VerletScarf {
  public readonly mesh: THREE.Mesh;
  private readonly segCount = 12;
  private readonly segLen = 0.165;
  private readonly curr: THREE.Vector3[] = [];
  private readonly prev: THREE.Vector3[] = [];
  private readonly geo: THREE.BufferGeometry;
  private readonly positions: Float32Array;
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpSide = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor() {
    for (let i = 0; i < this.segCount; i++) {
      this.curr.push(new THREE.Vector3(0, 1.2, i * this.segLen));
      this.prev.push(new THREE.Vector3(0, 1.2, i * this.segLen));
    }

    this.geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(this.segCount * 2 * 3);
    const uvs = new Float32Array(this.segCount * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i < this.segCount; i++) {
      const v = i / (this.segCount - 1);
      uvs[i * 4 + 0] = 0;
      uvs[i * 4 + 1] = v;
      uvs[i * 4 + 2] = 1;
      uvs[i * 4 + 3] = v;
      if (i < this.segCount - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geo.setIndex(indices);

    const mat = new THREE.MeshStandardMaterial({
      color: PALETTE.vermilion,
      roughness: 0.56,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = 'VerletVermilionScarf';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
  }

  public reset(anchor: THREE.Vector3, backDir: THREE.Vector3): void {
    for (let i = 0; i < this.segCount; i++) {
      const p = anchor.clone().addScaledVector(backDir, i * this.segLen);
      p.y -= i * 0.02;
      this.curr[i].copy(p);
      this.prev[i].copy(p);
    }
    this.rebuildGeometry();
  }

  public update(anchor: THREE.Vector3, playerVel: THREE.Vector3, time: number, dt: number, isGliding: boolean): void {
    const step = Math.min(dt, 0.033);
    const damping = 0.89;

    // Pin root node to A-Yuan's shoulder scarf anchor
    this.curr[0].copy(anchor);
    this.prev[0].copy(anchor);

    // Ambient breezy cliff wind + strong backward slipstream while gliding
    const windX = 5.5 + Math.sin(time * 2.4) * 2.2;
    const windZ = (isGliding ? 3.5 : 1.6) + Math.cos(time * 1.9) * 1.4;

    for (let i = 1; i < this.segCount; i++) {
      const c = this.curr[i];
      const p = this.prev[i];

      const vx = (c.x - p.x) * damping;
      const vy = (c.y - p.y) * damping;
      const vz = (c.z - p.z) * damping;
      p.copy(c);

      // Flutter wave increases toward the scarf tail
      const flutter = (i / this.segCount) * (isGliding ? 6.5 : 3.2);
      const ax = windX - playerVel.x * 0.55 + Math.sin(time * 9.5 - i * 0.7) * flutter;
      const ay = (isGliding ? -1.2 : -4.8) - playerVel.y * 0.25 + Math.cos(time * 7.8 - i * 0.6) * flutter * 0.55;
      const az = windZ - playerVel.z * 0.55;

      c.x += vx + ax * step * step;
      c.y += vy + ay * step * step;
      c.z += vz + az * step * step;
    }

    // Distance constraint solver (5 iterations for crisp cloth length)
    for (let iter = 0; iter < 5; iter++) {
      this.curr[0].copy(anchor);
      for (let i = 1; i < this.segCount; i++) {
        this.tmpDir.subVectors(this.curr[i], this.curr[i - 1]);
        const dist = this.tmpDir.length();
        if (dist > 0.0001) {
          const diff = (dist - this.segLen) / dist;
          if (i === 1) {
            this.curr[i].addScaledVector(this.tmpDir, -diff);
          } else {
            this.curr[i - 1].addScaledVector(this.tmpDir, diff * 0.35);
            this.curr[i].addScaledVector(this.tmpDir, -diff * 0.65);
          }
        }
      }
    }

    this.rebuildGeometry();
  }

  private rebuildGeometry(): void {
    for (let i = 0; i < this.segCount; i++) {
      const curr = this.curr[i];
      const next = this.curr[Math.min(i + 1, this.segCount - 1)];
      const prev = this.curr[Math.max(i - 1, 0)];
      this.tmpDir.subVectors(next, prev);
      if (this.tmpDir.lengthSq() < 0.0001) this.tmpDir.set(0, 0, 1);
      this.tmpDir.normalize();

      this.tmpSide.crossVectors(this.tmpDir, this.upVec);
      if (this.tmpSide.lengthSq() < 0.0001) this.tmpSide.set(1, 0, 0);
      this.tmpSide.normalize();

      // Elegant swallow-tail scarf taper (wider near collar, narrows then flares slightly near end)
      const t = i / (this.segCount - 1);
      const halfW = 0.13 * (1.0 - t * 0.32) * (i === this.segCount - 1 ? 0.35 : 1.0);

      const idx = i * 6;
      this.positions[idx + 0] = curr.x - this.tmpSide.x * halfW;
      this.positions[idx + 1] = curr.y - this.tmpSide.y * halfW;
      this.positions[idx + 2] = curr.z - this.tmpSide.z * halfW;
      this.positions[idx + 3] = curr.x + this.tmpSide.x * halfW;
      this.positions[idx + 4] = curr.y + this.tmpSide.y * halfW;
      this.positions[idx + 5] = curr.z + this.tmpSide.z * halfW;
    }

    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}
