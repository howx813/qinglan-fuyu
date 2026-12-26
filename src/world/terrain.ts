import * as THREE from 'three';
import { IslandSpec, LANDMARKS, PALETTE, WORLD_ISLANDS } from '../config/palette';

export interface ClimbWall {
  id: string;
  center: THREE.Vector3;
  normal: THREE.Vector3; // outward normal facing the climber
  halfWidth: number;
  minY: number;
  maxY: number;
  topLandingPos: THREE.Vector3;
}

export interface WalkablePlatform {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y: number;
  surface: 'wood' | 'stone';
}

export interface IslandPenetration {
  islandId: string;
  depth: number;
  normalX: number;
  normalZ: number;
}

export interface TerrainSystem {
  group: THREE.Group;
  climbWalls: ClimbWall[];
  platforms: WalkablePlatform[];
  sampleHeight(x: number, z: number, maxY?: number): { y: number; surface: 'grass' | 'stone' | 'water' | 'wood'; islandId: string } | null;
  isInsidePool(x: number, z: number): boolean;
  isInsideIslandRock(x: number, y: number, z: number): boolean;
  resolveAirborneRockCollision(pos: THREE.Vector3): IslandPenetration | null;
  getGrassSpawnPoints(count: number): Array<{ x: number; y: number; z: number; scale: number; isFlower: boolean }>;
}

/** Deterministic lightweight 2D value noise for organic cliff ridges & gentle meadow undulation */
function hash2(x: number, z: number): number {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2(x: number, z: number): number {
  return 0.55 * noise2(x, z) + 0.30 * noise2(x * 2.13 + 7.1, z * 2.13 - 4.3) + 0.15 * noise2(x * 4.3, z * 4.3);
}

/** Exact analytical perimeter modulation for each floating island so visuals & physics match 100% */
export function islandEdgeFactor(spec: IslandSpec, x: number, z: number): number {
  const dx = (x - spec.center.x) / spec.radiusX;
  const dz = (z - spec.center.z) / spec.radiusZ;
  const r = Math.hypot(dx, dz);
  const ang = Math.atan2(dz, dx);
  const rimWarp =
    0.09 * Math.sin(ang * 3.0 + spec.seed) +
    0.06 * Math.cos(ang * 5.0 - spec.seed * 1.7) +
    0.035 * Math.sin(ang * 8.0 + spec.seed * 2.3);
  return r / (1.0 + rimWarp);
}

/** Exact surface height on top of an island */
export function islandTopHeight(spec: IslandSpec, x: number, z: number, normR: number): number {
  const n = fbm2(x * 0.08 + spec.seed * 3.1, z * 0.08 - spec.seed * 2.4) - 0.5;
  let h = spec.topY + n * (spec.isMain ? 0.95 : 1.8) * (1.0 - Math.min(1, normR * normR * 0.65));

  // Keep key architectural areas gently flattened for clean placement & crisp player footing
  if (spec.id === 'isle1') {
    // Pool basin carved subtly on left-front meadow
    const pdx = Math.abs(x - LANDMARKS.poolCenter.x);
    const pdz = Math.abs(z - LANDMARKS.poolCenter.z);
    if (pdx < LANDMARKS.poolHalfSize.x && pdz < LANDMARKS.poolHalfSize.y) {
      return LANDMARKS.poolCenter.y - 0.22;
    }
    // Gentle rise toward the north arch-bridge approach so meadow meets bridge south lip (Z=31.6) seamlessly
    if (z < 37.5) {
      const ramp = THREE.MathUtils.clamp((37.5 - z) / 6.2, 0, 1);
      const smoothRamp = ramp * ramp * (3 - 2 * ramp);
      h += smoothRamp * 1.28;
    }
  } else if (spec.id === 'isle2_upper') {
    // Keep waterwheel & valve terrace level so machinery sits flush
    h = THREE.MathUtils.lerp(h, spec.topY, 0.72);
  } else if (spec.id === 'isle3_summit') {
    // Flat stone plaza around Wind Pagoda
    const dPag = Math.hypot(x - LANDMARKS.pagodaPos.x, z - LANDMARKS.pagodaPos.z);
    if (dPag < 13.5) {
      h = THREE.MathUtils.lerp(h, spec.topY, 0.85);
    }
  }

  // Slight organic lip bevel right at the outer rim
  if (normR > 0.91) {
    const t = (normR - 0.91) / 0.09;
    h -= t * t * 0.45;
  }
  return h;
}

/**
 * Builds a single sculpted floating island mesh with:
 *  - Smooth grass-capped terraced top (vertex-colored emerald/moss/earth)
 *  - Stratified jagged floating cliff underside tapering to organic rock spires
 *    with warm sunlit ochre & cool slate-blue rock strata!
 */
function buildFloatingIslandMesh(spec: IslandSpec): THREE.Mesh {
  const segsR = spec.isMain ? 44 : 26;
  const topRings = spec.isMain ? 10 : 5;
  const cliffRings = spec.isMain ? 12 : 8;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const colGrassCenter = new THREE.Color(0x236c42);
  const colGrassEdge = new THREE.Color(0x428b44);
  // Stratified rock cliff palette with crisp slate shadow readability (never muddy black)
  const colRockTop = new THREE.Color(PALETTE.cliffSun);
  const colRockMid = new THREE.Color(PALETTE.cliffSlate);
  const colRockDeep = new THREE.Color(0x2d445a);
  const tmpCol = new THREE.Color();

  // Center vertex on top
  const cTopY = islandTopHeight(spec, spec.center.x, spec.center.z, 0);
  positions.push(spec.center.x, cTopY, spec.center.z);
  colors.push(colGrassCenter.r, colGrassCenter.g, colGrassCenter.b);

  const ringStarts: number[] = [];

  // 1. Top meadow concentric rings
  for (let rIdx = 1; rIdx <= topRings; rIdx++) {
    ringStarts.push(positions.length / 3);
    const frac = rIdx / topRings;
    for (let s = 0; s < segsR; s++) {
      const ang = (s / segsR) * Math.PI * 2;
      const rimWarp =
        0.09 * Math.sin(ang * 3.0 + spec.seed) +
        0.06 * Math.cos(ang * 5.0 - spec.seed * 1.7) +
        0.035 * Math.sin(ang * 8.0 + spec.seed * 2.3);
      const radScale = frac * (1.0 + rimWarp);
      const x = spec.center.x + Math.cos(ang) * spec.radiusX * radScale;
      const z = spec.center.z + Math.sin(ang) * spec.radiusZ * radScale;
      const y = islandTopHeight(spec, x, z, frac);
      positions.push(x, y, z);

      const nCol = fbm2(x * 0.14, z * 0.14);
      tmpCol.copy(colGrassCenter).lerp(colGrassEdge, THREE.MathUtils.clamp(frac * 0.6 + nCol * 0.5, 0, 1));
      if (frac > 0.94) tmpCol.lerp(colRockTop, 0.35);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  // 2. Stratified rocky cliff underside tapering to dramatic floating stalactite base
  for (let cIdx = 1; cIdx <= cliffRings; cIdx++) {
    ringStarts.push(positions.length / 3);
    const t = cIdx / cliffRings; // 0 at rim -> 1 at bottom tip
    // Taper profile: holds bold rock shelf near top, then carves inward into floating spire
    const profileR = Math.pow(1.0 - t, 0.72) * (1.0 + 0.08 * Math.sin(t * Math.PI * 3.0));
    const dropY = Math.pow(t, 1.08) * spec.depth;

    for (let s = 0; s < segsR; s++) {
      const ang = (s / segsR) * Math.PI * 2;
      const rimWarp =
        0.09 * Math.sin(ang * 3.0 + spec.seed) +
        0.06 * Math.cos(ang * 5.0 - spec.seed * 1.7) +
        0.035 * Math.sin(ang * 8.0 + spec.seed * 2.3);
      // Craggy vertical rock ribs & strata ledges
      const rib = 1.0 + 0.16 * Math.sin(ang * 7.0 + spec.seed * 1.3 + t * 2.2) * (1.0 - t * 0.4);
      const strata = 0.06 * Math.sin(t * Math.PI * 9.0 + ang * 2.0);
      const radScale = Math.max(0.02, (1.0 + rimWarp) * profileR * rib + strata);

      const x = spec.center.x + Math.cos(ang) * spec.radiusX * radScale;
      const z = spec.center.z + Math.sin(ang) * spec.radiusZ * radScale;
      const rimY = islandTopHeight(spec, spec.center.x + Math.cos(ang) * spec.radiusX * (1 + rimWarp), spec.center.z + Math.sin(ang) * spec.radiusZ * (1 + rimWarp), 1.0);
      const y = rimY - dropY - 0.8 * Math.sin(ang * 4.0 + spec.seed) * t * (1.0 - t);
      positions.push(x, y, z);

      // Sunlit warm ochre on upper sun-facing facets, deep cool slate-blue on lower/shadow facets
      const sunFacing = Math.max(0, Math.cos(ang - 0.75) * 0.5 + 0.5);
      tmpCol.copy(colRockTop).lerp(colRockMid, THREE.MathUtils.clamp(t * 0.95 + (1 - sunFacing) * 0.35, 0, 1));
      tmpCol.lerp(colRockDeep, THREE.MathUtils.clamp((t - 0.35) * 1.25, 0, 0.88));
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  // Bottom stalactite apex vertex
  const bottomIdx = positions.length / 3;
  positions.push(spec.center.x, spec.topY - spec.depth - 2.2, spec.center.z);
  colors.push(colRockDeep.r, colRockDeep.g, colRockDeep.b);

  // Fan triangles from center to first top ring
  const firstRing = ringStarts[0];
  for (let s = 0; s < segsR; s++) {
    const ns = (s + 1) % segsR;
    indices.push(0, firstRing + ns, firstRing + s);
  }

  // Quad strips between all concentric rings
  for (let r = 0; r < ringStarts.length - 1; r++) {
    const r0 = ringStarts[r];
    const r1 = ringStarts[r + 1];
    for (let s = 0; s < segsR; s++) {
      const ns = (s + 1) % segsR;
      indices.push(r0 + s, r0 + ns, r1 + ns);
      indices.push(r0 + s, r1 + ns, r1 + s);
    }
  }

  // Bottom tip cap
  const lastRing = ringStarts[ringStarts.length - 1];
  for (let s = 0; s < segsR; s++) {
    const ns = (s + 1) % segsR;
    indices.push(lastRing + s, lastRing + ns, bottomIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.02,
    flatShading: !spec.isMain,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `Island_${spec.id}`;
  mesh.receiveShadow = true;
  mesh.castShadow = spec.isMain;
  return mesh;
}

/** Builds carved stone pool border, stepping stones, steles, timber scaffolding & climbable walls */
function buildArchitecturalLandmarks(
  group: THREE.Group,
  climbWalls: ClimbWall[],
  platforms: WalkablePlatform[]
): void {
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x5c686e, roughness: 0.88 });
  const mossStoneMat = new THREE.MeshStandardMaterial({ color: 0x3f634d, roughness: 0.90 });
  const cedarMat = new THREE.MeshStandardMaterial({ color: PALETTE.timberCedar, roughness: 0.80 });
  const darkBeamMat = new THREE.MeshStandardMaterial({ color: PALETTE.timberDark, roughness: 0.86 });
  const chalkGripMat = new THREE.MeshStandardMaterial({
    color: 0xd6d0be,
    roughness: 0.92,
  });

  // 1. Isle 1 Carved Stone Reflection Pool Rim (matching Concept Art North Star!)
  const pc = LANDMARKS.poolCenter;
  const hx = LANDMARKS.poolHalfSize.x;
  const hz = LANDMARKS.poolHalfSize.y;
  const rimThick = 0.75;
  const rimH = 0.42;

  const rimSpecs = [
    { pos: [pc.x, pc.y + 0.05, pc.z - hz - rimThick * 0.4], size: [hx * 2 + rimThick * 2, rimH, rimThick] },
    { pos: [pc.x, pc.y + 0.05, pc.z + hz + rimThick * 0.4], size: [hx * 2 + rimThick * 2, rimH, rimThick] },
    { pos: [pc.x - hx - rimThick * 0.4, pc.y + 0.05, pc.z], size: [rimThick, rimH, hz * 2] },
    { pos: [pc.x + hx + rimThick * 0.4, pc.y + 0.05, pc.z], size: [rimThick, rimH, hz * 2] },
  ];
  rimSpecs.forEach((r, idx) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(r.size[0], r.size[1], r.size[2]), idx % 2 === 0 ? stoneMat : mossStoneMat);
    m.position.set(r.pos[0], r.pos[1], r.pos[2]);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  });

  // Ancient carved wind steles next to the pool (environmental storytelling)
  const steleData = [
    { pos: new THREE.Vector3(-13.2, 1.1, 41.2), rotY: 0.45, h: 2.8 },
    { pos: new THREE.Vector3(-10.8, 0.9, 36.6), rotY: 0.25, h: 2.2 },
    { pos: new THREE.Vector3(-10.5, 19.6, -16.5), rotY: -0.3, h: 2.5 }, // Hidden climb route stele
  ];
  steleData.forEach((st) => {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.95, st.h, 0.42), stoneMat);
    slab.position.set(st.pos.x, st.pos.y + st.h * 0.42, st.pos.z);
    slab.rotation.y = st.rotY;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);
    // Subtle carved jade glyph inlay on stele face
    const glyph = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, st.h * 0.48, 0.45),
      new THREE.MeshStandardMaterial({ color: 0x24b8a8, emissive: 0x19a896, emissiveIntensity: 0.65, roughness: 0.4 })
    );
    glyph.position.copy(slab.position);
    glyph.rotation.y = st.rotY;
    group.add(glyph);
  });

  // Flagstone path stepping stones on Isle 1 cleanly above meadow height (zero z-clip!)
  for (let i = 0; i < 8; i++) {
    const z = 47.0 - i * 2.1;
    const x = Math.sin(i * 0.65) * 0.9;
    const isle1 = WORLD_ISLANDS[0];
    const normR = islandEdgeFactor(isle1, x, z);
    const groundY = islandTopHeight(isle1, x, z, Math.min(1, normR));
    const step = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.05, 0.24, 7), i % 3 === 0 ? mossStoneMat : stoneMat);
    step.position.set(x, groundY + 0.08, z);
    step.receiveShadow = true;
    group.add(step);
  }

  // Walkable platform for the arch bridge spanning Isle 1 -> Isle 1 Launch Spur
  platforms.push({
    minX: -2.0,
    maxX: 2.0,
    minZ: 20.0,
    maxZ: 31.6,
    y: 2.45,
    surface: 'stone',
  });

  // 2. Isle 2 Timber Scaffolding & Climbable Cliff Wall (Route A: Lower Pier Y=8.5 -> Upper Terrace Y=19.5)
  // Positioned along the front cliff face of Isle 2 Upper (Z = -14.8, X = -5.5..+2.5)
  const scaffoldGroup = new THREE.Group();
  scaffoldGroup.name = 'TimberScaffolding';

  // Mid-height timber scaffold landing platform (Y = 14.0) positioned cleanly outside cliff rock!
  const midDeckY = 14.0;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.34, 3.4), cedarMat);
  deck.position.set(-1.5, midDeckY, -12.6);
  deck.castShadow = true;
  deck.receiveShadow = true;
  scaffoldGroup.add(deck);
  platforms.push({
    minX: -4.9,
    maxX: 1.9,
    minZ: -14.3,
    maxZ: -10.9,
    y: midDeckY + 0.17,
    surface: 'wood',
  });

  // Top gangplank bridge connecting upper ladder cleanly onto Isle 2 Upper Terrace!
  const topPlank = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.30, 4.6), cedarMat);
  topPlank.position.set(-1.5, 19.55, -14.8);
  topPlank.castShadow = true;
  topPlank.receiveShadow = true;
  scaffoldGroup.add(topPlank);
  platforms.push({
    minX: -3.2,
    maxX: 0.2,
    minZ: -17.1,
    maxZ: -12.5,
    y: 19.7,
    surface: 'wood',
  });

  // Vertical timber posts & diagonal cross-braces
  const postXs = [-4.6, -1.5, 1.6];
  const postZs = [-14.0, -11.2];
  for (const px of postXs) {
    for (const pz of postZs) {
      const h = pz < -12.5 ? 11.8 : 6.2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, h, 8), darkBeamMat);
      post.position.set(px, 8.2 + h * 0.5, pz);
      post.castShadow = true;
      scaffoldGroup.add(post);
    }
  }
  for (let i = 0; i < 2; i++) {
    const cx = -3.05 + i * 3.1;
    const brace = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 0.14), cedarMat);
    brace.position.set(cx, 11.4, -11.2);
    brace.rotation.z = i === 0 ? 0.52 : -0.52;
    scaffoldGroup.add(brace);
  }

  // Timber climbing ladder rungs & chalked grips (zero cliff clipping!)
  const rungConfigs = [
    { x: -1.5, z: -11.05, minY: 8.8, maxY: 14.1, width: 2.2 },
    { x: -1.5, z: -13.10, minY: 14.2, maxY: 19.6, width: 2.4 },
  ];
  rungConfigs.forEach((rc, idx) => {
    // Timber side rails
    for (const sx of [-rc.width * 0.45, rc.width * 0.45]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, rc.maxY - rc.minY + 0.4, 0.18), darkBeamMat);
      rail.position.set(rc.x + sx, (rc.minY + rc.maxY) * 0.5, rc.z);
      scaffoldGroup.add(rail);
    }
    // Horizontal rungs + bright chalked rock holds for unmistakable visual navigation (DSH C2)
    const count = Math.floor((rc.maxY - rc.minY) / 0.65);
    for (let k = 0; k <= count; k++) {
      const ry = rc.minY + k * 0.65;
      const rung = new THREE.Mesh(new THREE.BoxGeometry(rc.width, 0.13, 0.22), k % 2 === 0 ? cedarMat : chalkGripMat);
      rung.position.set(rc.x, ry, rc.z + 0.08);
      rung.castShadow = true;
      scaffoldGroup.add(rung);
    }

    climbWalls.push({
      id: `scaffold_climb_${idx}`,
      center: new THREE.Vector3(rc.x, (rc.minY + rc.maxY) * 0.5, rc.z + 0.25),
      normal: new THREE.Vector3(0, 0, 1),
      halfWidth: rc.width * 0.72,
      minY: rc.minY - 0.5,
      maxY: rc.maxY,
      topLandingPos: new THREE.Vector3(rc.x, rc.maxY + 0.35, rc.z - 1.35),
    });
  });

  // Secondary timber lookout overhang on Isle 2 East side (visual storytelling & jump-off point)
  const eastPier = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.3, 2.8), cedarMat);
  eastPier.position.set(9.5, 9.1, -11.5);
  eastPier.rotation.y = -0.35;
  eastPier.castShadow = true;
  eastPier.receiveShadow = true;
  scaffoldGroup.add(eastPier);
  platforms.push({
    minX: 7.2,
    maxX: 11.8,
    minZ: -13.1,
    maxZ: -9.9,
    y: 9.25,
    surface: 'wood',
  });

  // Upper Stone Aqueduct Arch supporting water cleanly PAST the cliff rim to Z = -40.6!
  const archSpan = new THREE.Mesh(new THREE.BoxGeometry(3.1, 1.5, 17.6), stoneMat);
  archSpan.position.set(-7.2, 18.8, -32.0);
  archSpan.castShadow = true;
  archSpan.receiveShadow = true;
  scaffoldGroup.add(archSpan);
  platforms.push({
    minX: -8.8,
    maxX: -5.6,
    minZ: -40.8,
    maxZ: -23.5,
    y: 19.55,
    surface: 'stone',
  });

  group.add(scaffoldGroup);
}

/** Creates the complete sculpted floating-island world and collision query API */
export function createTerrainSystem(): TerrainSystem {
  const group = new THREE.Group();
  group.name = 'FloatingIslesTerrain';

  const mainIslands = WORLD_ISLANDS.filter((i) => i.isMain);
  const climbWalls: ClimbWall[] = [];
  const platforms: WalkablePlatform[] = [];

  for (const spec of WORLD_ISLANDS) {
    const mesh = buildFloatingIslandMesh(spec);
    group.add(mesh);
  }

  buildArchitecturalLandmarks(group, climbWalls, platforms);

  function isInsidePool(x: number, z: number): boolean {
    return (
      Math.abs(x - LANDMARKS.poolCenter.x) < LANDMARKS.poolHalfSize.x - 0.15 &&
      Math.abs(z - LANDMARKS.poolCenter.z) < LANDMARKS.poolHalfSize.y - 0.15
    );
  }

  function sampleHeight(
    x: number,
    z: number,
    maxY = Infinity
  ): { y: number; surface: 'grass' | 'stone' | 'water' | 'wood'; islandId: string } | null {
    let best: { y: number; surface: 'grass' | 'stone' | 'water' | 'wood'; islandId: string } | null = null;

    // 1. Check elevated walkable wooden scaffolds & stone bridge platforms
    for (const p of platforms) {
      if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) {
        let py = p.y;
        // Curved arch bridge profile
        if (p.surface === 'stone' && p.minZ === 20.0 && p.maxZ === 31.6) {
          const t = (z - 20.0) / 11.6;
          py = 1.6 + Math.sin(t * Math.PI) * 1.65 + (1 - t) * 1.45;
        }
        if (py <= maxY && (!best || py > best.y)) {
          best = { y: py, surface: p.surface, islandId: 'platform' };
        }
      }
    }

    // 2. Check main floating island top terrain
    for (const spec of mainIslands) {
      const normR = islandEdgeFactor(spec, x, z);
      if (normR <= 1.02) {
        const y = islandTopHeight(spec, x, z, Math.min(1.0, normR));
        let surface: 'grass' | 'stone' | 'water' | 'wood' = 'grass';
        if (spec.id === 'isle1' && isInsidePool(x, z)) {
          surface = 'water';
        } else if (spec.id === 'isle3_summit' && Math.hypot(x - LANDMARKS.pagodaPos.x, z - LANDMARKS.pagodaPos.z) < 12.5) {
          surface = 'stone';
        }
        if (y <= maxY && (!best || y > best.y)) {
          best = { y, surface, islandId: spec.id };
        }
      }
    }

    return best;
  }

  /** Approximate solid cliff radius scale (normalized by islandEdgeFactor) at a given depth fraction. */
  function cliffSolidScale(tNorm: number): number {
    const t = THREE.MathUtils.clamp(tNorm, 0, 0.999);
    const profileR = Math.pow(1.0 - t, 0.72) * (1.0 + 0.08 * Math.sin(t * Math.PI * 3.0));
    return Math.min(1.06, profileR * 1.12 + 0.05);
  }

  function findRockPenetration(x: number, y: number, z: number): (IslandPenetration & { pushScale: number; centerX: number; centerZ: number }) | null {
    let worst: (IslandPenetration & { pushScale: number; centerX: number; centerZ: number }) | null = null;
    for (const spec of mainIslands) {
      const normR = islandEdgeFactor(spec, x, z);
      if (normR >= 1.08) continue;

      // Above the local top meadow surface = landing / skimming, not rock clipping
      const localTop = islandTopHeight(spec, x, z, Math.min(1, normR));
      if (y >= localTop - 0.2) continue;
      // Below the island underside tip = open cloud sea, no solid rock
      const depthBelowTop = spec.topY - y;
      if (depthBelowTop >= spec.depth) continue;

      const solidR = cliffSolidScale(depthBelowTop / spec.depth);
      if (normR >= solidR - 0.002) continue;

      const pushScale = (solidR + 0.01) / Math.max(normR, 0.0001);
      const outX = x - spec.center.x;
      const outZ = z - spec.center.z;
      const len = Math.hypot(outX * spec.radiusX, outZ * spec.radiusZ) || 1;
      const normalX = (outX * spec.radiusX) / len;
      const normalZ = (outZ * spec.radiusZ) / len;
      // Pick deepest normalized penetration
      const depthWorld = (solidR - normR) * Math.min(spec.radiusX, spec.radiusZ);
      if (!worst || depthWorld > worst.depth) {
        worst = {
          islandId: spec.id,
          depth: depthWorld,
          normalX: normalX || 1,
          normalZ,
          pushScale,
          centerX: spec.center.x,
          centerZ: spec.center.z,
        };
      }
    }
    return worst;
  }

  function isInsideIslandRock(x: number, y: number, z: number): boolean {
    return findRockPenetration(x, y, z) !== null;
  }

  function resolveAirborneRockCollision(pos: THREE.Vector3): IslandPenetration | null {
    const hit = findRockPenetration(pos.x, pos.y, pos.z);
    if (!hit) return null;

    const originX = pos.x;
    const originY = pos.y;
    const originZ = pos.z;
    const depth = hit.depth;

    // Fast path: radial push out of the primary island
    const pushedX = hit.centerX + (originX - hit.centerX) * hit.pushScale;
    const pushedZ = hit.centerZ + (originZ - hit.centerZ) * hit.pushScale;
    if (!isInsideIslandRock(pushedX, originY, pushedZ)) {
      pos.x = pushedX;
      pos.z = pushedZ;
      return { islandId: hit.islandId, depth, normalX: hit.normalX, normalZ: hit.normalZ };
    }

    // Overlapping island twins (Isle 2 upper/east): search smallest escape vector to open air
    let bestX = originX;
    let bestZ = originZ;
    let bestDist = Infinity;
    let bestDx = hit.normalX;
    let bestDz = hit.normalZ;
    const directions = 32;
    for (let i = 0; i < directions; i++) {
      const ang = (i / directions) * Math.PI * 2;
      const dirX = Math.cos(ang);
      const dirZ = Math.sin(ang);
      for (let dist = 0.5; dist <= 18; dist += 0.5) {
        if (dist >= bestDist) break;
        const cx = originX + dirX * dist;
        const cz = originZ + dirZ * dist;
        if (!isInsideIslandRock(cx, originY, cz)) {
          bestX = cx;
          bestZ = cz;
          bestDist = dist;
          bestDx = dirX;
          bestDz = dirZ;
          break;
        }
      }
    }

    pos.x = bestX;
    pos.z = bestZ;
    return { islandId: hit.islandId, depth, normalX: bestDx, normalZ: bestDz };
  }

  function getGrassSpawnPoints(count: number): Array<{ x: number; y: number; z: number; scale: number; isFlower: boolean }> {
    const pts: Array<{ x: number; y: number; z: number; scale: number; isFlower: boolean }> = [];
    // Weighted distribution across main islands (richest meadow on Isle 1 & Isle 2!)
    const weights = [0.46, 0.08, 0.14, 0.16, 0.05, 0.11];
    let s = 1337;
    const rand = () => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };

    for (let i = 0; i < mainIslands.length; i++) {
      const spec = mainIslands[i];
      const target = Math.floor(count * (weights[i] ?? 0.08));
      let added = 0;
      let tries = 0;
      while (added < target && tries < target * 4) {
        tries++;
        const ang = rand() * Math.PI * 2;
        const rr = Math.sqrt(rand()) * 0.93;
        const x = spec.center.x + Math.cos(ang) * spec.radiusX * rr;
        const z = spec.center.z + Math.sin(ang) * spec.radiusZ * rr;
        const normR = islandEdgeFactor(spec, x, z);
        if (normR > 0.93) continue;

        // Exclude pool + stone rim
        if (spec.id === 'isle1') {
          if (
            Math.abs(x - LANDMARKS.poolCenter.x) < LANDMARKS.poolHalfSize.x + 1.0 &&
            Math.abs(z - LANDMARKS.poolCenter.z) < LANDMARKS.poolHalfSize.y + 1.0
          ) {
            continue;
          }
          // Leave subtle footpath clearance down center
          if (Math.abs(x - Math.sin((47 - z) * 0.3) * 0.9) < 1.05 && z > 31 && z < 49) {
            continue;
          }
        }
        // Exclude waterwheel stone terrace & pagoda stone plinth
        if (spec.id === 'isle2_upper' && Math.hypot(x - LANDMARKS.waterwheelPos.x, z - LANDMARKS.waterwheelPos.z) < 4.5) {
          continue;
        }
        if (spec.id === 'isle3_summit' && Math.hypot(x - LANDMARKS.pagodaPos.x, z - LANDMARKS.pagodaPos.z) < 10.2) {
          continue;
        }

        const y = islandTopHeight(spec, x, z, normR);
        pts.push({
          x,
          y,
          z,
          scale: 0.72 + rand() * 0.72,
          isFlower: rand() < 0.045,
        });
        added++;
      }
    }
    return pts;
  }

  return { group, climbWalls, platforms, sampleHeight, isInsidePool, isInsideIslandRock, resolveAirborneRockCollision, getGrassSpawnPoints };
}
