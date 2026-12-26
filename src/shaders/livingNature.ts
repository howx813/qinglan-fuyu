import * as THREE from 'three';
import { LANDMARKS, PALETTE, RENDER_BUDGET } from '../config/palette';
import { TerrainSystem } from '../world/terrain';

export interface ThermalSpec {
  id: string;
  position: THREE.Vector3;
  radius: number;
  height: number;
  liftSpeed: number;
  requiresWaterfall: boolean;
}

export interface BoostRingSpec {
  id: string;
  position: THREE.Vector3;
  direction: THREE.Vector3;
  radius: number;
  requiresWaterfall: boolean;
}

export interface LivingNatureSystem {
  group: THREE.Group;
  thermals: ThermalSpec[];
  boostRings: BoostRingSpec[];
  setPlayerState(pos: THREE.Vector3, vel: THREE.Vector3): void;
  addPoolRipple(x: number, z: number, time: number): void;
  setWaterfallFlow(flow: number, instant?: boolean): void;
  setGrassDensity(ultra: boolean): void;
  update(time: number, dt: number): void;
}

/**
 * Living World Shaders for 《青岚浮屿》:
 *  1. 16,500+ interactive wind-swept curved grass blades + white wildflowers (parts around player feet!)
 *  2. Shallow turquoise reflection pool with 8-slot real-time expanding circular ripple rings
 *  3. Dynamic Hanging Waterfall (悬瀑) + Aqueduct stream + Mist Plume + Sunlit Rainbow Arc
 *  4. Helical jade Thermal Updrafts & Bronze-Jade Wind-Bell Boost Rings
 *  5. Sealing cloud mist barrier in front of Isle 3 that dissipates when waterfall activates
 */
export function createLivingNature(terrain: TerrainSystem): LivingNatureSystem {
  const group = new THREE.Group();
  group.name = 'LivingNature';

  const sunDir = RENDER_BUDGET.sunDirection.clone();

  // ============================================================================
  // 1. INTERACTIVE WIND-SWEPT GRASS SEA (InstancedMesh + Custom Vertex/Fragment Shader)
  // ============================================================================
  const maxGrass = 16500;
  const spawnPts = terrain.getGrassSpawnPoints(maxGrass);
  const actualCount = spawnPts.length;

  // Tapered 5-triangle curved grass blade geometry
  const bladeGeo = new THREE.BufferGeometry();
  const bladeVerts = new Float32Array([
    -0.068, 0.0, 0.0,
     0.068, 0.0, 0.0,
    -0.052, 0.28, 0.02,
     0.052, 0.28, 0.02,
    -0.026, 0.56, 0.07,
     0.026, 0.56, 0.07,
     0.0,   0.86, 0.15,
  ]);
  const bladeUVs = new Float32Array([
    0, 0,  1, 0,
    0, 0.35, 1, 0.35,
    0, 0.70, 1, 0.70,
    0.5, 1.0,
  ]);
  const bladeIdx = [
    0, 1, 2,  1, 3, 2,
    2, 3, 4,  3, 5, 4,
    4, 5, 6,
  ];
  bladeGeo.setAttribute('position', new THREE.BufferAttribute(bladeVerts, 3));
  bladeGeo.setAttribute('uv', new THREE.BufferAttribute(bladeUVs, 2));
  bladeGeo.setIndex(bladeIdx);
  bladeGeo.computeVertexNormals();

  const grassUniforms = {
    uTime: { value: 0 },
    uPlayerPos: { value: new THREE.Vector3(0, -100, 0) },
    uPlayerVel: { value: new THREE.Vector3(0, 0, 0) },
    uSunDir: { value: sunDir },
    uRootColor: { value: new THREE.Color(PALETTE.grassRoot) },
    uMidColor: { value: new THREE.Color(PALETTE.grassMid) },
    uTipColor: { value: new THREE.Color(PALETTE.grassTip) },
  };

  const grassMat = new THREE.ShaderMaterial({
    uniforms: grassUniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPlayerPos;
      uniform vec3 uPlayerVel;
      attribute float aFlower;
      varying float vHeight;
      varying float vWave;
      varying float vFlower;
      varying vec3 vWorldPos;

      void main() {
        vHeight = uv.y;
        vFlower = aFlower;

        // World anchor of this grass blade instance
        vec4 anchor = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 localPos = position;

        // Traveling wind gusts across the archipelago
        float windPhase = anchor.x * 0.14 + anchor.z * 0.11 - uTime * 2.15;
        float gust = sin(windPhase) * 0.65 + sin(windPhase * 2.3 + anchor.x * 0.25) * 0.35;
        vWave = gust * 0.5 + 0.5;

        float bend = vHeight * vHeight;
        localPos.x += (0.24 + gust * 0.22) * bend;
        localPos.z += (0.12 + gust * 0.14) * bend;

        vec4 worldPos = instanceMatrix * vec4(localPos, 1.0);

        // Real-time player foot parting interaction (CRITTERZ-style living meadow!)
        vec3 toBlade = worldPos.xyz - uPlayerPos;
        float horizDist = length(toBlade.xz);
        float vertDist = abs(anchor.y - uPlayerPos.y);
        if (horizDist < 2.25 && vertDist < 1.9) {
          float push = (1.0 - smoothstep(0.18, 2.25, horizDist)) * bend;
          vec2 pushDir = horizDist > 0.001 ? normalize(toBlade.xz) : vec2(1.0, 0.0);
          float speedBoost = 1.0 + clamp(length(uPlayerVel.xz) * 0.08, 0.0, 0.6);
          worldPos.xz += pushDir * push * 0.88 * speedBoost;
          worldPos.y -= push * 0.42;
        }

        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uRootColor;
      uniform vec3 uMidColor;
      uniform vec3 uTipColor;
      uniform vec3 uSunDir;
      varying float vHeight;
      varying float vWave;
      varying float vFlower;
      varying vec3 vWorldPos;

      void main() {
        // Rich AO at roots, vibrant jade mid, sunlit chartreuse-gold tips
        vec3 col = mix(uRootColor, uMidColor, smoothstep(0.0, 0.55, vHeight));
        col = mix(col, uTipColor, smoothstep(0.42, 1.0, vHeight));

        // Rolling wind-wave sunlit shimmer
        col += vec3(0.09, 0.11, 0.03) * vWave * vHeight;

        // Delicate white & buttercup wildflower tips on ~4.5% of blades
        if (vFlower > 0.5 && vHeight > 0.72) {
          vec3 flowerCol = vFlower > 0.75 ? vec3(0.95, 0.93, 0.84) : vec3(0.94, 0.84, 0.42);
          col = mix(col, flowerCol, smoothstep(0.72, 0.88, vHeight));
        }

        // Subtle atmospheric distance perspective tint
        float camDist = length(cameraPosition - vWorldPos);
        float fogAmt = smoothstep(55.0, 210.0, camDist);
        col = mix(col, vec3(0.56, 0.74, 0.82), fogAmt * 0.50);

        gl_FragColor = vec4(min(col, vec3(0.84)), 1.0);
      }
    `,
  });

  const flowerFlags = new Float32Array(actualCount);
  const grassInst = new THREE.InstancedMesh(bladeGeo, grassMat, actualCount);
  grassInst.frustumCulled = false;

  const dummy = new THREE.Object3D();
  let seed = 9001;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < actualCount; i++) {
    const pt = spawnPts[i];
    dummy.position.set(pt.x, pt.y - 0.03, pt.z);
    dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.22);
    dummy.scale.set(pt.scale * (0.85 + rand() * 0.35), pt.scale, pt.scale);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
    flowerFlags[i] = pt.isFlower ? (rand() > 0.3 ? 0.85 : 0.65) : 0.0;
  }
  bladeGeo.setAttribute('aFlower', new THREE.InstancedBufferAttribute(flowerFlags, 1));
  grassInst.instanceMatrix.needsUpdate = true;
  group.add(grassInst);

  // ============================================================================
  // 2. SHALLOW TURQUOISE REFLECTION POOL WITH REAL-TIME FOOTSTEP RIPPLES
  // ============================================================================
  const rippleSlots = 8;
  const rippleArray: THREE.Vector4[] = [];
  for (let i = 0; i < rippleSlots; i++) {
    rippleArray.push(new THREE.Vector4(0, 0, -999, 0));
  }
  let rippleCursor = 0;

  const poolUniforms = {
    uTime: { value: 0 },
    uRipples: { value: rippleArray },
    uShallow: { value: new THREE.Color(PALETTE.poolShallow) },
    uDeep: { value: new THREE.Color(PALETTE.poolDeep) },
    uSunDir: { value: sunDir },
  };

  const poolMat = new THREE.ShaderMaterial({
    uniforms: poolUniforms,
    transparent: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec4 uRipples[8];
      uniform vec3 uShallow;
      uniform vec3 uDeep;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec2 p = vWorldPos.xz;
        // Caustic shimmer pattern
        float c1 = sin(p.x * 2.6 + uTime * 1.4) * cos(p.y * 2.4 - uTime * 1.1);
        float c2 = sin((p.x + p.y) * 3.5 - uTime * 1.8);
        float caustic = smoothstep(0.35, 0.95, (c1 + c2) * 0.5 + 0.5);

        // Edge depth darkening & shoreline foam
        float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
        vec3 col = mix(uShallow, uDeep, smoothstep(0.02, 0.38, edgeDist));

        // Fresnel sky reflection
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, vec3(0.0, 1.0, 0.0)), 0.0), 3.0);
        col = mix(col, vec3(0.70, 0.87, 0.93), fresnel * 0.62);
        col += vec3(0.18, 0.30, 0.28) * caustic * 0.38;

        // Subtle shoreline stone-edge foam
        float foam = smoothstep(0.06, 0.0, edgeDist) * (0.55 + 0.45 * sin(uTime * 2.5 + p.x * 4.0));
        col = mix(col, vec3(0.88, 0.94, 0.94), foam * 0.55);

        // Real-time circular expanding footstep ripples!
        float rippleSum = 0.0;
        for (int i = 0; i < 8; i++) {
          vec4 rp = uRipples[i];
          float age = uTime - rp.z;
          if (age > 0.0 && age < 2.2) {
            float d = length(p - rp.xy);
            float radius = age * 2.4;
            float ring = exp(-pow((d - radius) * 5.2, 2.0)) * (1.0 - age / 2.2);
            rippleSum += ring;
          }
        }
        col = mix(col, vec3(0.92, 0.96, 0.96), clamp(rippleSum * 0.85, 0.0, 0.85));

        // Crisp sun specular glints
        vec3 hVec = normalize(uSunDir + viewDir);
        float spec = pow(max(dot(normalize(vec3(c1 * 0.08, 1.0, c2 * 0.08)), hVec), 0.0), 48.0);
        col += vec3(0.90, 0.87, 0.76) * spec * 0.35;

        gl_FragColor = vec4(min(col, vec3(0.84)), 0.88);
      }
    `,
  });

  const poolGeo = new THREE.PlaneGeometry(LANDMARKS.poolHalfSize.x * 2, LANDMARKS.poolHalfSize.y * 2, 1, 1);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMesh = new THREE.Mesh(poolGeo, poolMat);
  poolMesh.position.copy(LANDMARKS.poolCenter);
  group.add(poolMesh);

  // ============================================================================
  // 3. DYNAMIC HANGING WATERFALL (悬瀑) + AQUEDUCT STREAM + MIST + RAINBOW ARC
  // ============================================================================
  const waterfallUniforms = {
    uTime: { value: 0 },
    uFlow: { value: 0.08 }, // Subtle dry trickle initially -> surges to 1.0 when valve is turned!
  };

  // Curved cascading waterfall ribbon plunging 36m in full open air into the cloud sea!
  const wfHeight = 36.0;
  const wfWidth = 5.6;
  const wfGeo = new THREE.PlaneGeometry(wfWidth, wfHeight, 16, 40);
  const wfPos = wfGeo.attributes.position;
  for (let i = 0; i < wfPos.count; i++) {
    const py = wfPos.getY(i);
    const t = (wfHeight * 0.5 - py) / wfHeight;
    // Graceful parabolic arc shooting cleanly forward away from the cliff face!
    const forwardZ = -Math.pow(t, 0.62) * 6.4;
    const widenX = 0.72 + t * 0.65;
    wfPos.setX(i, wfPos.getX(i) * widenX);
    wfPos.setZ(i, forwardZ);
  }
  wfGeo.computeVertexNormals();

  const wfMat = new THREE.ShaderMaterial({
    uniforms: waterfallUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlow;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        // vUv.y = 1 at top lip, 0 at cloud sea bottom
        float topDown = 1.0 - vUv.y;
        // Reveal water curtain progressively as uFlow rises
        float activeMask = smoothstep(topDown - 0.12, topDown + 0.04, uFlow * 1.15);
        if (activeMask < 0.02) discard;

        float speed = 2.4 + uFlow * 2.2;
        float n1 = noise(vec2(vUv.x * 7.5, vUv.y * 4.5 + uTime * speed));
        float n2 = noise(vec2(vUv.x * 16.0 - 2.3, vUv.y * 9.0 + uTime * speed * 1.45));
        float streaks = smoothstep(0.32, 0.82, n1 * 0.6 + n2 * 0.4);

        vec3 aquaCol = vec3(0.11, 0.56, 0.68);
        vec3 foamCol = vec3(0.84, 0.90, 0.92);
        vec3 col = mix(aquaCol, foamCol, streaks * 0.82);
        // Crest whitewater foam right at the top lip
        col = mix(col, foamCol, smoothstep(0.84, 0.99, vUv.y) * 0.78);

        float edgeX = sin(vUv.x * 3.14159);
        float bottomFade = smoothstep(0.0, 0.22, vUv.y);
        float alpha = edgeX * bottomFade * activeMask * (0.58 + 0.40 * streaks) * (0.35 + 0.65 * uFlow);

        gl_FragColor = vec4(min(col, vec3(0.86)), alpha);
      }
    `,
  });

  const waterfallMesh = new THREE.Mesh(wfGeo, wfMat);
  waterfallMesh.position.set(LANDMARKS.waterfallTop.x, LANDMARKS.waterfallTop.y - wfHeight * 0.5, LANDMARKS.waterfallTop.z);
  group.add(waterfallMesh);

  // Aqueduct channel flowing water surface (between Waterwheel & open-air Waterfall lip)
  const aqGeo = new THREE.PlaneGeometry(2.1, 17.6, 4, 20);
  aqGeo.rotateX(-Math.PI / 2);
  const aqMat = new THREE.ShaderMaterial({
    uniforms: waterfallUniforms,
    transparent: true,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlow;
      varying vec2 vUv;
      void main() {
        float wave = sin(vUv.y * 32.0 + uTime * 7.5) * 0.5 + 0.5;
        vec3 col = mix(vec3(0.12, 0.54, 0.66), vec3(0.82, 0.90, 0.92), wave * 0.40);
        float alpha = smoothstep(0.05, 0.35, uFlow) * 0.90;
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const aqueductWater = new THREE.Mesh(aqGeo, aqMat);
  aqueductWater.position.set(LANDMARKS.waterwheelPos.x, LANDMARKS.waterwheelPos.y + 0.56, -31.8);
  group.add(aqueductWater);

  // Waterfall Mist Plume & Sunlit Spectral Rainbow Arc (angled cleanly across waterfall & camera!)
  const rainbowUniforms = {
    uFlow: waterfallUniforms.uFlow,
    uTime: waterfallUniforms.uTime,
  };
  const rainbowGeo = new THREE.RingGeometry(8.2, 12.2, 48, 1, 0, Math.PI);
  const rainbowMat = new THREE.ShaderMaterial({
    uniforms: rainbowUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vPos;
      void main() {
        vPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFlow;
      uniform float uTime;
      varying vec2 vPos;
      void main() {
        float r = (length(vPos) - 8.2) / 4.0;
        float arcFade = smoothstep(0.0, 0.22, vPos.y / 12.2) * smoothstep(0.0, 0.18, r) * smoothstep(1.0, 0.82, r);
        vec3 c = 0.52 + 0.48 * cos(6.28318 * (r * 0.82 + vec3(0.0, 0.33, 0.67)));
        float alpha = arcFade * smoothstep(0.35, 1.0, uFlow) * 0.72 * (0.94 + 0.06 * sin(uTime * 1.5));
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(c, alpha);
      }
    `,
  });
  const rainbowMesh = new THREE.Mesh(rainbowGeo, rainbowMat);
  rainbowMesh.position.set(LANDMARKS.waterfallTop.x + 1.8, 2.5, LANDMARKS.waterfallTop.z - 5.0);
  rainbowMesh.rotation.y = -0.58;
  group.add(rainbowMesh);

  // Rising spray mist puffs at waterfall base (soft cool mist, never blinding white)
  const mistPuffs: THREE.Mesh[] = [];
  const mistMat = new THREE.MeshBasicMaterial({
    color: 0xcfe2ea,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(2.2 + (i % 3) * 0.9, 1), mistMat);
    m.position.set(
      LANDMARKS.waterfallTop.x + Math.sin(i * 1.7) * 3.8,
      -8.0 + (i % 4) * 2.2,
      LANDMARKS.waterfallTop.z - 4.5 + Math.cos(i * 1.3) * 3.0
    );
    group.add(m);
    mistPuffs.push(m);
  }

  // Sealing Cloud Mist Gate before Isle 3 (parts & fades away once Waterfall activates!)
  const sealClouds: THREE.Mesh[] = [];
  const sealMat = new THREE.MeshBasicMaterial({
    color: 0xb7d0de,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  for (let i = 0; i < 7; i++) {
    const sc = new THREE.Mesh(new THREE.IcosahedronGeometry(4.5 + (i % 3) * 1.5, 2), sealMat);
    sc.position.set(-12 + i * 4.2, 23 + Math.sin(i) * 3.5, -52 + (i % 2) * 3.5);
    sc.scale.set(1.4, 0.85, 1.1);
    group.add(sc);
    sealClouds.push(sc);
  }

  // ============================================================================
  // 4. HELICAL JADE THERMAL UPDRAFTS & WIND-BELL BOOST RINGS
  // ============================================================================
  const thermals: ThermalSpec[] = [
    // Thermal 1: Main chasm between Isle 1 Launch Spur & Isle 2 Lower Pier
    { id: 'thermal_chasm1', position: new THREE.Vector3(0, -1.5, 4.0), radius: 5.2, height: 18.5, liftSpeed: 10.5, requiresWaterfall: false },
    // Thermal 2: Route B East Canyon Wind Loop (alternative to climbing Isle 2 scaffold!)
    // Moved east of the East Outcrop into open canyon air so the column never intersects lake rock
    { id: 'thermal_east_loop', position: new THREE.Vector3(26.0, 6.5, -13.5), radius: 4.5, height: 19.0, liftSpeed: 11.2, requiresWaterfall: false },
    // Thermal 3: Grand Waterfall Updraft (positioned cleanly in open gorge air beyond cliff rim!)
    { id: 'thermal_waterfall_grand', position: new THREE.Vector3(-4.0, 5.5, -48.5), radius: 6.5, height: 32.0, liftSpeed: 13.8, requiresWaterfall: true },
  ];

  const thermalMeshes: Array<{ spec: ThermalSpec; mesh: THREE.Group; mat: THREE.ShaderMaterial }> = [];

  for (const th of thermals) {
    const tGroup = new THREE.Group();
    tGroup.position.copy(th.position);

    const tMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uActive: { value: th.requiresWaterfall ? 0.12 : 1.0 },
        uColor: { value: new THREE.Color(PALETTE.jadeWind) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uActive;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          // Rising helical wind ribbons
          float helix1 = sin(vUv.x * 18.8495 - vUv.y * 14.0 + uTime * 4.5);
          float helix2 = sin(vUv.x * 12.5663 - vUv.y * 9.0 + uTime * 3.1 + 1.4);
          float ribbon = smoothstep(0.62, 0.96, helix1) * 0.7 + smoothstep(0.72, 0.98, helix2) * 0.5;
          float vFade = smoothstep(0.0, 0.15, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
          float alpha = ribbon * vFade * 0.42 * uActive;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(uColor * 1.25, alpha);
        }
      `,
    });

    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(th.radius * 0.9, th.radius * 0.55, th.height, 24, 1, true), tMat);
    cyl.position.y = th.height * 0.5;
    tGroup.add(cyl);

    // Inner counter-rotating swirl cylinder for rich depth
    const innerCyl = new THREE.Mesh(new THREE.CylinderGeometry(th.radius * 0.48, th.radius * 0.30, th.height * 0.92, 18, 1, true), tMat);
    innerCyl.position.y = th.height * 0.48;
    innerCyl.rotation.y = 1.2;
    tGroup.add(innerCyl);

    group.add(tGroup);
    thermalMeshes.push({ spec: th, mesh: tGroup, mat: tMat });
  }

  // Wind-Bell Aerial Boost Rings guiding the grand waterfall glide to Isle 3 Pagoda Summit
  const boostRings: BoostRingSpec[] = [
    { id: 'ring_1', position: new THREE.Vector3(-4.0, 26.5, -47.0), direction: new THREE.Vector3(0.15, 0.28, -0.95).normalize(), radius: 3.4, requiresWaterfall: true },
    { id: 'ring_2', position: new THREE.Vector3(-1.5, 31.0, -56.5), direction: new THREE.Vector3(0.1, 0.18, -0.98).normalize(), radius: 3.4, requiresWaterfall: true },
    { id: 'ring_3', position: new THREE.Vector3(0.0, 33.5, -65.5), direction: new THREE.Vector3(0, 0.05, -1).normalize(), radius: 3.4, requiresWaterfall: true },
  ];

  const ringObjects: Array<{ spec: BoostRingSpec; group: THREE.Group; mat: THREE.MeshStandardMaterial }> = [];
  for (const br of boostRings) {
    const rg = new THREE.Group();
    rg.position.copy(br.position);
    rg.lookAt(br.position.clone().add(br.direction));

    const rMat = new THREE.MeshStandardMaterial({
      color: PALETTE.chimeGold,
      emissive: PALETTE.jadeWind,
      emissiveIntensity: 0.25,
      roughness: 0.3,
      metalness: 0.65,
      transparent: true,
      opacity: 0.22,
    });
    const torus = new THREE.Mesh(new THREE.TorusGeometry(br.radius, 0.16, 10, 32), rMat);
    rg.add(torus);

    // Inner jade wind rune accents
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.9, 4), rMat);
      fin.position.set(Math.cos(a) * (br.radius + 0.35), Math.sin(a) * (br.radius + 0.35), 0);
      fin.rotation.z = a - Math.PI / 2;
      rg.add(fin);
    }

    group.add(rg);
    ringObjects.push({ spec: br, group: rg, mat: rMat });
  }

  let currentFlow = 0.08;
  let targetFlow = 0.08;

  return {
    group,
    thermals,
    boostRings,
    setPlayerState(pos: THREE.Vector3, vel: THREE.Vector3) {
      grassUniforms.uPlayerPos.value.copy(pos);
      grassUniforms.uPlayerVel.value.copy(vel);
    },
    addPoolRipple(x: number, z: number, time: number) {
      rippleArray[rippleCursor].set(x, z, time, 1.0);
      rippleCursor = (rippleCursor + 1) % rippleSlots;
    },
    setWaterfallFlow(flow: number, instant = false) {
      targetFlow = THREE.MathUtils.clamp(flow, 0.08, 1.0);
      if (instant) {
        currentFlow = targetFlow;
        waterfallUniforms.uFlow.value = currentFlow;
      }
    },
    setGrassDensity(ultra: boolean) {
      grassInst.count = ultra ? actualCount : Math.floor(actualCount * 0.45);
    },
    update(time: number, dt: number) {
      grassUniforms.uTime.value = time;
      poolUniforms.uTime.value = time;
      waterfallUniforms.uTime.value = time;

      currentFlow = THREE.MathUtils.lerp(currentFlow, targetFlow, Math.min(1, dt * 1.4));
      waterfallUniforms.uFlow.value = currentFlow;

      // Waterfall mist rises & thickens with flow
      mistMat.opacity = Math.max(0, (currentFlow - 0.2) * 0.72);
      mistPuffs.forEach((m, idx) => {
        m.position.y = -8.5 + ((time * 1.8 + idx * 1.3) % 7.5);
        const s = 0.8 + Math.sin(time * 1.4 + idx) * 0.25;
        m.scale.setScalar(s * (0.4 + currentFlow * 0.9));
      });

      // Sealing cloud barrier parts outward once waterfall awakens!
      const clearProgress = THREE.MathUtils.clamp((currentFlow - 0.25) / 0.75, 0, 1);
      sealMat.opacity = 0.78 * (1.0 - clearProgress);
      sealClouds.forEach((sc, idx) => {
        const side = idx < 3 ? -1 : 1;
        sc.position.x = -12 + idx * 4.2 + side * clearProgress * 22.0;
        sc.visible = sealMat.opacity > 0.02;
      });

      // Animate helical thermal updrafts
      for (const t of thermalMeshes) {
        t.mat.uniforms.uTime.value = time;
        const active = t.spec.requiresWaterfall ? THREE.MathUtils.clamp((currentFlow - 0.2) / 0.7, 0.06, 1.0) : 1.0;
        t.mat.uniforms.uActive.value = active;
        t.mesh.rotation.y = time * 0.45;
      }

      // Animate Boost Rings
      for (const r of ringObjects) {
        const active = r.spec.requiresWaterfall ? THREE.MathUtils.clamp((currentFlow - 0.3) / 0.65, 0, 1) : 1;
        r.mat.opacity = 0.18 + active * 0.82;
        r.mat.emissiveIntensity = 0.18 + active * 1.15;
        r.group.rotation.z = time * (0.4 + active * 0.8);
      }
    },
  };
}
