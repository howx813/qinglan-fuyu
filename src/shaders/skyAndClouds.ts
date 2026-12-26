import * as THREE from 'three';
import { PALETTE, RENDER_BUDGET } from '../config/palette';

export interface SkyCloudSystem {
  group: THREE.Group;
  update(time: number, dt: number): void;
}

/**
 * Creates the sunlit Ghibli-Eastern sky dome, multi-layer parallax cloud sea,
 * sculpted drifting cumulus cloud clusters, and diagonal Tyndall god-rays.
 * Strictly LDR sky/clouds (< 0.92 luminance) so selective Bloom never washes out the frame.
 */
export function createSkyAndClouds(): SkyCloudSystem {
  const group = new THREE.Group();
  group.name = 'SkyAndClouds';

  const sunDir = RENDER_BUDGET.sunDirection.clone();

  // 1. Stylized Atmospheric Sky Dome with painterly horizon band & soft sun halo
  const skyUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir },
    uZenithColor: { value: new THREE.Color(PALETTE.skyZenith) },
    uMidColor: { value: new THREE.Color(PALETTE.skyMid) },
    uHorizonColor: { value: new THREE.Color(PALETTE.skyHorizon) },
    uSunColor: { value: new THREE.Color(0xfff1d0) },
  };

  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.04 + vec2(13.7, 7.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -0.35, 1.0);

        // Rich azure-to-celadon afternoon gradient
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(-0.02, 0.24, h));
        col = mix(col, uZenithColor, smoothstep(0.18, 0.72, h));

        // Cool cloud-abyss undertone below horizon
        vec3 abyssCol = vec3(0.47, 0.65, 0.80);
        col = mix(abyssCol, col, smoothstep(-0.24, 0.02, h));

        // High painterly drifting cirrus & distant cumulus wisps (strictly LDR!)
        if (dir.y > 0.02) {
          vec2 skyUV = dir.xz / (dir.y + 0.22);
          float c1 = fbm(skyUV * 0.65 + vec2(uTime * 0.006, uTime * 0.003));
          float c2 = fbm(skyUV * 1.45 - vec2(uTime * 0.004, -uTime * 0.005));
          float cloudMask = smoothstep(0.52, 0.78, c1 * 0.72 + c2 * 0.28) * smoothstep(0.02, 0.16, dir.y) * smoothstep(0.82, 0.25, dir.y);
          float sunSide = clamp(dot(dir, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
          vec3 cloudLit = mix(vec3(0.56, 0.70, 0.80), vec3(0.84, 0.84, 0.79), sunSide);
          col = mix(col, cloudLit, cloudMask * 0.68);
        }

        // Crisp afternoon sun halo (clamped strictly below bloom threshold!)
        float sunDot = max(dot(dir, uSunDir), 0.0);
        col += uSunColor * pow(sunDot, 26.0) * 0.16;
        col += uSunColor * smoothstep(0.9965, 0.9994, sunDot) * 0.32;

        // Subtle warm-horizon atmospheric haze
        float horizonGlow = exp(-abs(dir.y) * 9.0) * (0.20 + 0.22 * max(dot(dir, uSunDir), 0.0));
        col = mix(col, vec3(0.76, 0.86, 0.88), horizonGlow * 0.30);

        gl_FragColor = vec4(min(col, vec3(0.86)), 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(340, 32, 24), skyMat);
  group.add(skyMesh);

  // 2. Multi-Layer Undulating Sea of Clouds (3 parallax strata below the floating islands)
  const cloudSeaUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir },
    uTopColor: { value: new THREE.Color(PALETTE.cloudTop) },
    uShadowColor: { value: new THREE.Color(PALETTE.cloudShadow) },
  };

  const cloudLayers = [
    { y: -15.5, speed: 0.014, opacity: 0.94, scale: 1.0 },
    { y: -22.0, speed: 0.009, opacity: 0.96, scale: 1.15 },
    { y: -30.0, speed: 0.006, opacity: 1.0, scale: 1.3 },
  ];

  cloudLayers.forEach((layer, idx) => {
    const geo = new THREE.PlaneGeometry(520, 520, 96, 96);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: cloudSeaUniforms.uTime,
        uSunDir: cloudSeaUniforms.uSunDir,
        uTopColor: cloudSeaUniforms.uTopColor,
        uShadowColor: cloudSeaUniforms.uShadowColor,
        uLayerIdx: { value: idx },
        uSpeed: { value: layer.speed },
        uOpacity: { value: layer.opacity },
      },
      transparent: idx < 2,
      depthWrite: idx === 2,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uLayerIdx;
        uniform float uSpeed;
        varying vec2 vWorldXZ;
        varying float vWave;
        varying float vDist;

        float waveFn(vec2 p, float t) {
          float w = sin(p.x * 0.045 + t * 1.1) * cos(p.y * 0.038 - t * 0.8) * 2.6;
          w += sin(p.x * 0.11 - p.y * 0.09 + t * 1.6) * 1.15;
          w += cos(p.x * 0.022 + p.y * 0.025 + t * 0.5) * 2.0;
          return w;
        }

        void main() {
          vec3 pos = position;
          float t = uTime * (0.45 + uLayerIdx * 0.12);
          float h = waveFn(pos.xz + vec2(uLayerIdx * 31.0, uLayerIdx * 17.0), t);
          pos.y += h;
          vWave = h;
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vWorldXZ = wp.xz;
          vDist = length(wp.xz - vec2(0.0, -20.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uTopColor;
        uniform vec3 uShadowColor;
        uniform float uLayerIdx;
        uniform float uSpeed;
        uniform float uOpacity;
        varying vec2 vWorldXZ;
        varying float vWave;
        varying float vDist;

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
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = p * 2.02 + vec2(9.2, 5.7);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec2 uv = vWorldXZ * 0.016 + vec2(uTime * uSpeed, uTime * uSpeed * 0.45) + uLayerIdx * 3.7;
          float n = fbm(uv);
          float billow = smoothstep(0.28, 0.78, n + vWave * 0.045);

          // Warm cream sunlit cloud crests + rich cerulean-slate shadow troughs (ZERO whiteout!)
          vec3 col = mix(uShadowColor, uTopColor, billow);
          col = mix(col, vec3(0.86, 0.84, 0.78), smoothstep(0.68, 0.95, billow) * 0.38);

          // Blend smoothly into distant horizon sky
          float horizonFade = smoothstep(130.0, 250.0, vDist);
          col = mix(col, vec3(0.64, 0.79, 0.86), horizonFade * 0.85);

          float alpha = uOpacity * (uLayerIdx < 1.5 ? smoothstep(0.24, 0.58, n) : 1.0);
          alpha *= (1.0 - smoothstep(235.0, 260.0, vDist));
          if (alpha < 0.02) discard;

          gl_FragColor = vec4(min(col, vec3(0.84)), alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, layer.y, -20);
    group.add(mesh);
  });

  // 3. Sculpted Stylized Ghibli Cumulus Cloud Puffs (Smooth Indexed Organic Spheres!)
  const puffCount = 210;
  const puffGeo = new THREE.SphereGeometry(1.0, 20, 14);
  const posAttr = puffGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    // Gentle billowy organic cumulus lobes + flat sunlit cloud base
    const billow = 1.0 + 0.14 * Math.sin(x * 3.2 + y * 2.4) * Math.cos(z * 3.1);
    posAttr.setXYZ(i, x * billow, (y < 0 ? y * 0.45 : y) * billow, z * billow);
  }
  puffGeo.computeVertexNormals();

  // Stylized Ghibli Toon-Lit Cumulus Cloud Shader (warm cream top + rich slate-blue shadow underside, NEVER blows out!)
  const puffMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir },
      uLitColor: { value: new THREE.Color(0xe2dfd6) },
      uMidColor: { value: new THREE.Color(0xa6bfd6) },
      uShadowColor: { value: new THREE.Color(0x5276a0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        mat3 nMat = mat3(modelMatrix) * mat3(instanceMatrix);
        vNormalW = normalize(nMat * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uLitColor;
      uniform vec3 uMidColor;
      uniform vec3 uShadowColor;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vec3 n = normalize(vNormalW);
        float ndl = dot(n, uSunDir) * 0.5 + 0.5;
        float upBias = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
        float shade = clamp(ndl * 0.65 + upBias * 0.35, 0.0, 1.0);
        // Painterly 3-band Ghibli cumulus shading
        vec3 col = mix(uShadowColor, uMidColor, smoothstep(0.18, 0.52, shade));
        col = mix(col, uLitColor, smoothstep(0.50, 0.84, shade));
        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, vec3(0.65, 0.80, 0.87), smoothstep(140.0, 290.0, dist) * 0.55);
        gl_FragColor = vec4(min(col, vec3(0.84)), 1.0);
      }
    `,
  });

  const puffInst = new THREE.InstancedMesh(puffGeo, puffMat, puffCount);
  const puffMeta: Array<{ base: THREE.Vector3; scale: THREE.Vector3; speed: number; phase: number }> = [];
  const dummy = new THREE.Object3D();

  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < puffCount; i++) {
    const isHorizonTower = i < 75;
    let x = 0;
    let y = -13;
    let z = -20;
    let sx = 10;
    let sy = 6;
    let sz = 10;

    if (isHorizonTower) {
      // Majestic distant cumulus cloud banks framing the sky (just like concept North Star!)
      const angle = (i / 75) * Math.PI * 2 + (rand() - 0.5) * 0.18;
      const dist = 125 + rand() * 85;
      x = Math.cos(angle) * dist;
      z = -25 + Math.sin(angle) * dist;
      y = -10 + rand() * 32;
      sx = 14 + rand() * 18;
      sy = 9 + rand() * 14;
      sz = 14 + rand() * 16;
    } else {
      // Mid-altitude floating sea-of-clouds billows drifting underneath & between islands
      x = (rand() - 0.5) * 240;
      z = -120 + rand() * 210;
      y = -17 + rand() * 9.5;
      // Avoid clipping right onto Isle 1 grass top
      if (Math.hypot(x, z - 40) < 26) y -= 9;
      sx = 8 + rand() * 13;
      sy = 3.8 + rand() * 4.5;
      sz = 8 + rand() * 12;
    }

    const base = new THREE.Vector3(x, y, z);
    const scale = new THREE.Vector3(sx, sy, sz);
    puffMeta.push({ base, scale, speed: 0.35 + rand() * 0.55, phase: rand() * Math.PI * 2 });

    dummy.position.copy(base);
    dummy.scale.copy(scale);
    dummy.rotation.y = rand() * Math.PI;
    dummy.updateMatrix();
    puffInst.setMatrixAt(i, dummy.matrix);
  }
  puffInst.instanceMatrix.needsUpdate = true;
  group.add(puffInst);

  // 4. Diagonal Golden Tyndall God-Rays slanting past Wind Pagoda
  const rayUniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0xfff1c8) },
  };
  const rayMat = new THREE.ShaderMaterial({
    uniforms: rayUniforms,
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
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float edge = sin(vUv.x * 3.14159);
        float vertical = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.15, vUv.y);
        float shimmer = 0.78 + 0.22 * sin(vUv.x * 9.0 + uTime * 0.6);
        float alpha = edge * edge * vertical * shimmer * 0.085;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });

  const rayPositions = [
    { pos: new THREE.Vector3(18, 48, -74), w: 18, h: 72 },
    { pos: new THREE.Vector3(34, 46, -86), w: 22, h: 76 },
    { pos: new THREE.Vector3(-12, 42, -58), w: 14, h: 64 },
  ];
  rayPositions.forEach((r) => {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.h), rayMat);
    plane.position.copy(r.pos);
    plane.rotation.set(0.08, -0.25, 0.56);
    group.add(plane);
  });

  return {
    group,
    update(time: number, _dt: number) {
      skyUniforms.uTime.value = time;
      cloudSeaUniforms.uTime.value = time;
      rayUniforms.uTime.value = time;

      // Gently drift cumulus puffs
      for (let i = 0; i < puffCount; i++) {
        const m = puffMeta[i];
        const driftX = ((m.base.x + time * m.speed + 180) % 360) - 180;
        const bobY = Math.sin(time * 0.35 + m.phase) * 0.45;
        dummy.position.set(driftX, m.base.y + bobY, m.base.z);
        dummy.scale.copy(m.scale);
        dummy.rotation.y = m.phase * 0.5;
        dummy.updateMatrix();
        puffInst.setMatrixAt(i, dummy.matrix);
      }
      puffInst.instanceMatrix.needsUpdate = true;
    },
  };
}
