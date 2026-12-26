import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { LANDMARKS, PALETTE, RENDER_BUDGET, WORLD_ISLANDS } from '../config/palette';
import { createSkyAndClouds, SkyCloudSystem } from '../shaders/skyAndClouds';
import { createTerrainSystem, TerrainSystem } from '../world/terrain';
import { createLivingNature, LivingNatureSystem } from '../shaders/livingNature';
import { AYuanController, PlayerInput } from '../character/ayuanController';
import { SoundEngine } from '../audio/soundEngine';
import { HudController } from '../ui/hud';

interface ChimeItem {
  id: number;
  mesh: THREE.Object3D;
  baseY: number;
  collected: boolean;
}

interface SavedState {
  x: number;
  y: number;
  z: number;
  waterfallActivated: boolean;
  collectedIds: number[];
}

export interface QinglanTelemetry {
  ready: boolean;
  mode: string;
  playing: boolean;
  paused: boolean;
  fps: number;
  drawCalls: number;
  triangles: number;
  playerPos: [number, number, number];
  playerState: string;
  stamina: number;
  chimesCollected: number;
  chimesTotal: number;
  waterfallActivated: boolean;
  waterfallFlow: number;
  summitReached: boolean;
  playerInRock: boolean;
  rockClipEvents: number;
  rockClipMaxDepth: number;
  consoleErrors: number;
}

export interface QinglanDebugAPI {
  startGame(skipIntro?: boolean): void;
  resetWorld(): void;
  setCameraShot(shotName: string | null): void;
  teleport(preset: string): void;
  activateWaterfall(instant?: boolean): void;
  getTelemetry(): QinglanTelemetry;
  listCameraShots(): string[];
}

declare global {
  interface Window {
    __QINGLAN__?: QinglanDebugAPI;
  }
}

const SAVE_KEY = 'qinglan_fuyu_save_v1';

const CHIME_COORDS: Array<[number, number, number]> = [
  // Isle 1 meadow & stone arch bridge (3)
  [0.0, 1.35, 36.2],
  [0.0, 2.5, 28.8],
  [0.0, 4.3, 21.8],
  // Chasm 1 glide & Thermal #1 (4)
  [0.0, 5.2, 11.2],
  [0.0, 9.2, 5.5],
  [0.0, 12.6, 1.0],
  [0.0, 10.6, -4.5],
  // Route A: Timber Scaffold & Hidden Stele Lookout (3)
  [-1.5, 15.2, -12.6],
  [-8.5, 20.8, -16.8],
  [-3.8, 21.0, -19.5],
  // Route B: East Wing Thermal Loop (3)
  [12.2, 11.8, -15.2],
  [16.8, 14.5, -21.0],
  [9.8, 21.8, -24.5],
  // Grand Waterfall Boost Glide (3)
  [-4.0, 26.5, -47.0],
  [-1.5, 31.0, -56.5],
  [0.0, 33.5, -65.5],
  // Isle 3 Pagoda Summit Plaza (2)
  [-5.5, 31.4, -74.0],
  [5.5, 31.4, -74.0],
];

export class QinglanGameWorld {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly skyClouds: SkyCloudSystem;
  private readonly terrain: TerrainSystem;
  private readonly nature: LivingNatureSystem;
  private readonly player: AYuanController;
  private readonly sound = new SoundEngine();
  private readonly hud: HudController;

  // Loaded Hero Object references
  private wheelRotor: THREE.Object3D | null = null;
  private valveHandle: THREE.Object3D | null = null;
  private pagodaBellGroup: THREE.Group | null = null;
  private chimes: ChimeItem[] = [];

  // Game progression state
  private ready = false;
  private playing = false;
  private paused = false;
  private ultraQuality = true;
  private reducedMotion = false;
  private waterfallActivated = false;
  private waterfallFlow = 0.08;
  private valveTurnProgress = 0; // 0..1
  private valveSoundCooldown = 0;
  private summitReached = false;
  private elapsedPlaySec = 0;

  // Camera state
  private camYaw = 0; // 0 = camera behind +Z looking toward -Z (Wind Pagoda)
  private camPitch = 0.14;
  private camDistance = 7.4;
  private camCurrentPos = new THREE.Vector3(0, 4.5, 57);
  private camCurrentLook = new THREE.Vector3(0, 2.2, 42);
  private targetFov = 52;
  private shakeTime = 0;
  private cutsceneTimer = 0;
  private cutsceneKind: 'none' | 'intro' | 'waterfall' | 'summit' = 'none';
  private forcedCameraShot: string | null = null;

  // Input state
  private keys = new Set<string>();
  private jumpQueued = false;
  private touchMove = new THREE.Vector2(0, 0);
  private touchJumpHeld = false;
  private touchInteractHeld = false;
  private isDraggingCamera = false;
  private cameraPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Telemetry & timing
  private clock = new THREE.Clock();
  private totalTime = 0;
  private fpsSamples: number[] = [];
  private lastSceneCalls = 0;
  private lastSceneTriangles = 0;
  private consoleErrors = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // 1. Renderer calibrated strictly to Art & Tech Bible (zero HDR washout!)
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = RENDER_BUDGET.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 2. Scene, Fog & Camera
    this.scene.fog = new THREE.FogExp2(PALETTE.fogColor, 0.0026);
    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.2, 600);

    // 3. Selective Bloom Post-Processing (threshold 1.38 — strictly emissive runes & flame cores!)
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    const origRender = renderPass.render.bind(renderPass);
    renderPass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
      origRender(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      this.lastSceneCalls = renderer.info.render.calls;
      this.lastSceneTriangles = renderer.info.render.triangles;
    };
    this.composer.addPass(renderPass);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      RENDER_BUDGET.bloomStrength,
      RENDER_BUDGET.bloomRadius,
      RENDER_BUDGET.bloomThreshold
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // 4. Calibrated Sunlight & Cool-Sky / Warm-Moss Hemisphere Fill
    const hemi = new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, RENDER_BUDGET.hemiIntensity);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(PALETTE.sunColor, RENDER_BUDGET.sunIntensity);
    this.sunLight.position.copy(RENDER_BUDGET.sunDirection).multiplyScalar(75);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 190;
    const d = 46;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle cool sky-rim backlight to carve crisp silhouettes on cliffs & A-Yuan
    const rimLight = new THREE.DirectionalLight(0x7cc8ef, 0.48);
    rimLight.position.set(-45, 28, -60);
    this.scene.add(rimLight);

    // 5. Core World Systems
    this.skyClouds = createSkyAndClouds();
    this.scene.add(this.skyClouds.group);

    this.terrain = createTerrainSystem();
    this.scene.add(this.terrain.group);

    this.nature = createLivingNature(this.terrain);
    this.scene.add(this.nature.group);

    this.player = new AYuanController(this.scene);

    // 6. HUD & Checkpoints
    const hasSave = Boolean(this.loadSavedState());
    this.hud = new HudController(
      {
        onStart: (fromCheckpoint) => this.startPlay(fromCheckpoint),
        onPause: () => this.setPaused(true),
        onResume: () => this.setPaused(false),
        onRestart: () => this.restartGame(),
        onQualityChange: (ultra) => this.setQuality(ultra),
        onReducedMotionChange: (r) => {
          this.reducedMotion = r;
        },
        onMuteToggle: (m) => this.sound.setMuted(m),
        onFreeGlide: () => {
          this.hud.hideVictory();
          this.setPaused(false);
        },
      },
      hasSave,
      this.sound.isMuted()
    );

    this.bindInputs();
    this.registerDebugHooks();
    this.loadAssets().then(() => {
      this.ready = true;
    });

    window.addEventListener('error', () => {
      this.consoleErrors++;
    });

    this.animate();
  }

  private async loadAssets(): Promise<void> {
    // Load Poly Haven CC0 HDRI for crisp natural PBR reflections
    try {
      const rgbe = new RGBELoader();
      const hdrTex = await rgbe.loadAsync('./assets/env/kloofendal_48d_partly_cloudy_1k.hdr');
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envRT = pmrem.fromEquirectangular(hdrTex);
      this.scene.environment = envRT.texture;
      hdrTex.dispose();
      pmrem.dispose();
    } catch {
      // Non-fatal fallback: hemisphere + directional lights already calibrated
    }

    const loader = new GLTFLoader();
    const loadModel = async (name: string): Promise<THREE.Object3D> => {
      const gltf = await loader.loadAsync(`./assets/models/${name}`);
      gltf.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              (mat as THREE.MeshStandardMaterial).envMapIntensity = RENDER_BUDGET.envMapIntensity;
            }
          }
        }
      });
      return gltf.scene;
    };

    const [ayuan, pagoda, waterwheel, pineProto, lanternProto, bridge, chimeProto] = await Promise.all([
      loadModel('ayuan.glb'),
      loadModel('wind_pagoda.glb'),
      loadModel('waterwheel_valve.glb'),
      loadModel('cliff_pine.glb'),
      loadModel('stone_lantern.glb'),
      loadModel('arch_bridge.glb'),
      loadModel('wind_chime.glb'),
    ]);

    // 1. Protagonist A-Yuan
    this.player.attachModel(ayuan);

    // 2. Iconic 3-Tier Wind-Steward Pagoda on Isle 3 Summit
    pagoda.position.copy(LANDMARKS.pagodaPos);
    pagoda.scale.setScalar(1.08);
    this.scene.add(pagoda);

    // Pagoda Summit Wind-Bell Altar in front of Pagoda entrance
    this.buildPagodaBellAltar();

    // 3. Waterwheel & Bronze Wind Valve on Isle 2 Upper Terrace
    waterwheel.position.copy(LANDMARKS.waterwheelPos);
    this.scene.add(waterwheel);
    this.wheelRotor = waterwheel.getObjectByName('WheelRotor') ?? null;
    this.valveHandle = waterwheel.getObjectByName('ValveHandle') ?? null;

    // 4. Stone Arch Bridge connecting Isle 1 Meadow -> Isle 1 Launch Spur
    bridge.position.copy(LANDMARKS.bridgePos);
    this.scene.add(bridge);

    // 5. Stylized Eastern Cliff Pines across main & framing islands
    const pinePlacements: Array<{ pos: [number, number, number]; scale: number; rotY: number }> = [
      { pos: [-14.2, -0.2, 46.5], scale: 1.25, rotY: 0.4 },
      { pos: [14.5, -0.2, 43.0], scale: 1.4, rotY: 2.3 },
      { pos: [10.8, 0.3, 30.8], scale: 1.15, rotY: 1.2 },
      { pos: [-6.4, 3.0, 15.2], scale: 1.05, rotY: -0.6 },
      { pos: [-9.2, 8.3, -9.2], scale: 1.25, rotY: 0.9 },
      { pos: [18.5, 12.8, -22.5], scale: 1.2, rotY: 2.8 },
      { pos: [-13.4, 19.3, -24.5], scale: 1.35, rotY: 0.3 },
      { pos: [9.8, 19.3, -29.0], scale: 1.28, rotY: -1.4 },
      { pos: [-14.5, 29.8, -75.0], scale: 1.45, rotY: 0.7 },
      { pos: [14.8, 29.8, -76.5], scale: 1.4, rotY: -2.1 },
      { pos: [-11.0, 29.8, -88.0], scale: 1.5, rotY: 1.8 },
      { pos: [12.0, 29.8, -89.0], scale: 1.35, rotY: -0.8 },
      // Framing distant spires
      { pos: [-47, 15.8, 12], scale: 1.6, rotY: 0.5 },
      { pos: [52, 21.8, 6], scale: 1.8, rotY: 1.9 },
      { pos: [-56, 27.8, -54], scale: 1.9, rotY: 2.5 },
      { pos: [58, 33.8, -62], scale: 1.8, rotY: -1.1 },
    ];
    for (const p of pinePlacements) {
      const tree = pineProto.clone(true);
      tree.position.set(p.pos[0], p.pos[1], p.pos[2]);
      tree.scale.setScalar(p.scale);
      tree.rotation.y = p.rotY;
      this.scene.add(tree);
    }

    // 6. Carved Mossy Stone Lanterns lighting landmarks & navigation beats
    const lanternCoords: Array<[number, number, number]> = [
      [3.6, 0.2, 46.2],
      [-3.2, 1.0, 31.8],
      [3.2, 3.2, 16.5],
      [-5.6, 8.5, -7.8],
      [3.8, 19.5, -21.8],
      [-5.5, 30.0, -68.8],
      [5.5, 30.0, -68.8],
    ];
    for (const lc of lanternCoords) {
      const lan = lanternProto.clone(true);
      lan.position.set(lc[0], lc[1], lc[2]);
      this.scene.add(lan);
    }

    // 7. 18 Collectible Wind Chime Shards (风鸣片)
    CHIME_COORDS.forEach((pos, idx) => {
      const m = chimeProto.clone(true);
      m.position.set(pos[0], pos[1], pos[2]);
      m.scale.setScalar(1.2);
      this.scene.add(m);
      this.chimes.push({ id: idx, mesh: m, baseY: pos[1], collected: false });
    });

    this.hud.setChimes(0, this.chimes.length);
  }

  private buildPagodaBellAltar(): void {
    const g = new THREE.Group();
    g.position.copy(LANDMARKS.pagodaBellPos);
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7e291d, roughness: 0.55 });
    const bronzeMat = new THREE.MeshStandardMaterial({
      color: PALETTE.chimeGold,
      emissive: 0xe8a428,
      emissiveIntensity: 1.4,
      roughness: 0.3,
      metalness: 0.78,
    });

    for (const sx of [-1.25, 1.25]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.2, 10), woodMat);
      post.position.set(sx, 0, 0);
      post.castShadow = true;
      g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.28, 0.32), woodMat);
    beam.position.set(0, 1.55, 0);
    g.add(beam);

    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.62, 1.15, 16), bronzeMat);
    bell.position.set(0, 0.72, 0);
    bell.name = 'SummitWindBell';
    g.add(bell);

    this.scene.add(g);
    this.pagodaBellGroup = g;
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
        e.preventDefault();
      }
      if (!this.keys.has(code)) {
        if (code === 'Space') this.jumpQueued = true;
        if (code === 'Escape' && this.playing) {
          this.setPaused(!this.paused);
        }
        if (code === 'KeyR' && this.playing) {
          this.restartGame();
        }
        if (code === 'KeyM') {
          this.sound.setMuted(!this.sound.isMuted());
        }
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // Smooth camera orbit via pointer drag on canvas (pointerId-isolated so multi-touch controls never interrupt!)
    this.canvas.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      if (!this.playing || this.paused || this.cameraPointerId !== null) return;
      this.cameraPointerId = e.pointerId;
      this.isDraggingCamera = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.isDraggingCamera || e.pointerId !== this.cameraPointerId || !this.playing || this.paused) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.camYaw -= dx * 0.0055;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * 0.004, -0.15, 0.92);
    });
    const endCameraDrag = (e: PointerEvent) => {
      if (e.pointerId === this.cameraPointerId) {
        this.isDraggingCamera = false;
        this.cameraPointerId = null;
      }
    };
    window.addEventListener('pointerup', endCameraDrag);
    window.addEventListener('pointercancel', endCameraDrag);

    // Auto-pause on tab hidden (DSH C4 compliance)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.playing && !this.paused) {
        this.setPaused(true);
      }
    });

    // Touch controls binding (DSH F3)
    const joy = document.getElementById('touch-joystick');
    const knob = document.getElementById('touch-knob');
    let joyOriginX = 0;
    let joyOriginY = 0;
    let joyId: number | null = null;
    joy?.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      joyId = e.pointerId;
      const rect = joy.getBoundingClientRect();
      joyOriginX = rect.left + rect.width * 0.5;
      joyOriginY = rect.top + rect.height * 0.5;
      joy.setPointerCapture(e.pointerId);
    });
    joy?.addEventListener('pointermove', (e) => {
      if (joyId !== e.pointerId) return;
      const dx = THREE.MathUtils.clamp((e.clientX - joyOriginX) / 42, -1, 1);
      const dy = THREE.MathUtils.clamp((e.clientY - joyOriginY) / 42, -1, 1);
      this.touchMove.set(dx, -dy);
      if (knob) {
        knob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
      }
    });
    const endJoy = () => {
      joyId = null;
      this.touchMove.set(0, 0);
      if (knob) knob.style.transform = 'translate(0px, 0px)';
    };
    joy?.addEventListener('pointerup', endJoy);
    joy?.addEventListener('pointercancel', endJoy);

    const tJump = document.getElementById('touch-jump');
    tJump?.addEventListener('pointerdown', () => {
      this.sound.unlock();
      this.jumpQueued = true;
      this.touchJumpHeld = true;
    });
    const endTouchJump = () => {
      this.touchJumpHeld = false;
    };
    tJump?.addEventListener('pointerup', endTouchJump);
    tJump?.addEventListener('pointercancel', endTouchJump);

    const tInt = document.getElementById('touch-interact');
    tInt?.addEventListener('pointerdown', () => {
      this.sound.unlock();
      this.touchInteractHeld = true;
    });
    const endTouchInt = () => {
      this.touchInteractHeld = false;
    };
    tInt?.addEventListener('pointerup', endTouchInt);
    tInt?.addEventListener('pointercancel', endTouchInt);

    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.composer.setSize(w, h);
    });
  }

  private startPlay(fromCheckpoint: boolean, skipIntro = false): void {
    this.sound.unlock();
    this.forcedCameraShot = null;
    this.playing = true;
    this.paused = false;
    this.hud.showTitle(false);
    this.hud.setPaused(false);
    this.hud.hideVictory();

    if (fromCheckpoint) {
      const saved = this.loadSavedState();
      if (saved) {
        this.player.resetPoseAt(new THREE.Vector3(saved.x, saved.y + 0.2, saved.z), Math.PI);
        if (saved.waterfallActivated) {
          this.activateWaterfall(true);
        }
        const set = new Set(saved.collectedIds);
        for (const c of this.chimes) {
          c.collected = set.has(c.id);
          c.mesh.visible = !c.collected;
        }
        this.hud.setChimes(this.getCollectedCount(), this.chimes.length);
        this.hud.showToast('已接续上次风道进度');
        return;
      }
    }

    if (!fromCheckpoint) {
      // Fresh start always begins cleanly before waterfall activation
      this.waterfallActivated = false;
      this.waterfallFlow = 0.08;
      this.nature.setWaterfallFlow(0.08);
      this.valveTurnProgress = 0;
      this.summitReached = false;
      this.elapsedPlaySec = 0;
      for (const c of this.chimes) {
        c.collected = false;
        c.mesh.visible = true;
      }
      this.hud.setChimes(0, this.chimes.length);
      this.player.resetPoseAt(LANDMARKS.playerStart, Math.PI);
    }

    if (!skipIntro) {
      this.cutsceneKind = 'intro';
      this.cutsceneTimer = 2.4;
      this.hud.showToast('迎风坪 · 展竹鸢越云崖，重启水车风阀');
    } else {
      this.cutsceneKind = 'none';
      this.cutsceneTimer = 0;
    }
  }

  private restartGame(): void {
    localStorage.removeItem(SAVE_KEY);
    this.waterfallActivated = false;
    this.waterfallFlow = 0.08;
    this.nature.setWaterfallFlow(0.08);
    this.valveTurnProgress = 0;
    this.summitReached = false;
    this.elapsedPlaySec = 0;
    this.camYaw = 0;
    this.camPitch = 0.24;
    this.forcedCameraShot = null;

    for (const c of this.chimes) {
      c.collected = false;
      c.mesh.visible = true;
    }
    this.hud.setChimes(0, this.chimes.length);
    this.hud.hideVictory();
    this.player.resetPoseAt(LANDMARKS.playerStart, Math.PI);
    this.setPaused(false);
    this.playing = true;
    this.hud.showTitle(false);
    this.hud.showToast('重新启程 · 迎风坪');
  }

  private setPaused(p: boolean): void {
    this.paused = p;
    this.hud.setPaused(p);
  }

  private setQuality(ultra: boolean): void {
    this.ultraQuality = ultra;
    this.nature.setGrassDensity(ultra);
    this.renderer.setPixelRatio(ultra ? Math.min(window.devicePixelRatio, 2) : 1);
    this.bloomPass.enabled = ultra;
  }

  private getCollectedCount(): number {
    let n = 0;
    for (const c of this.chimes) if (c.collected) n++;
    return n;
  }

  private saveCheckpoint(): void {
    try {
      const payload: SavedState = {
        x: this.player.position.x,
        y: this.player.position.y,
        z: this.player.position.z,
        waterfallActivated: this.waterfallActivated,
        collectedIds: this.chimes.filter((c) => c.collected).map((c) => c.id),
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota / private mode
    }
  }

  private loadSavedState(): SavedState | null {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as SavedState;
    } catch {
      return null;
    }
  }

  public activateWaterfall(instant = false): void {
    if (this.waterfallActivated && !instant) return;
    this.waterfallActivated = true;
    this.valveTurnProgress = 1;
    this.nature.setWaterfallFlow(1.0, instant);
    if (instant) {
      this.waterfallFlow = 1.0;
    } else {
      this.sound.playWaterfallAwakenChord();
      this.cutsceneKind = 'waterfall';
      this.cutsceneTimer = 3.8;
      this.shakeTime = this.reducedMotion ? 0 : 0.65;
      this.hud.showToast('水车重启！悬瀑贯通云海，司风主风道已苏醒！', 4.5);
      this.saveCheckpoint();
    }
  }

  private readPlayerInput(): PlayerInput {
    let mx = this.touchMove.x;
    let mz = this.touchMove.y;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz -= 1;

    // Keyboard camera turn fallback (Q / E when not near valve)
    if (this.keys.has('KeyQ')) this.camYaw += 0.032;

    const jumpPressed = this.jumpQueued;
    this.jumpQueued = false;

    return {
      moveX: THREE.MathUtils.clamp(mx, -1, 1),
      moveZ: THREE.MathUtils.clamp(mz, -1, 1),
      jumpPressed,
      jumpHeld: this.keys.has('Space') || this.touchJumpHeld,
      sprintHeld: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      interactHeld: this.keys.has('KeyE') || this.touchInteractHeld,
    };
  }

  private updateInteractionsAndObjectives(dt: number, input: PlayerInput): void {
    const p = this.player.position;

    // 1. Collect Wind Chimes
    for (const c of this.chimes) {
      if (c.collected) continue;
      c.mesh.rotation.y = this.totalTime * 1.45 + c.id;
      c.mesh.position.y = c.baseY + Math.sin(this.totalTime * 2.2 + c.id) * 0.22;

      if (p.distanceTo(c.mesh.position) < 2.25) {
        c.collected = true;
        c.mesh.visible = false;
        this.sound.playWindChime(false);
        const count = this.getCollectedCount();
        this.hud.setChimes(count, this.chimes.length);
        this.saveCheckpoint();
        if (count === this.chimes.length) {
          this.hud.showToast('集齐全部 18 枚风鸣片！云海季风共鸣！', 4.0);
        }
      }
    }

    // 2. Waterwheel Bronze Wind Valve Interaction (Core Climax Mechanic!)
    let promptLabel: string | null = null;
    let promptProgress = 0;
    let touchActionLabel = '风阀';
    const isTouch = this.hud.isTouchMode();

    if (!this.waterfallActivated) {
      const dValve = p.distanceTo(LANDMARKS.valvePos);
      if (dValve < 4.5) {
        promptLabel = isTouch ? '按住「风阀」转动铜风阀 · 贯通悬瀑' : '按住 E 转动铜风阀 · 贯通悬瀑';
        touchActionLabel = '风阀';
        if (input.interactHeld) {
          this.valveTurnProgress = Math.min(1, this.valveTurnProgress + dt * 0.72);
          if (this.valveHandle) {
            this.valveHandle.rotation.y += dt * 4.5;
          }
          this.valveSoundCooldown -= dt;
          if (this.valveSoundCooldown <= 0) {
            this.sound.playValveTurnTick();
            this.valveSoundCooldown = 0.22;
          }
          if (this.valveTurnProgress >= 1) {
            this.activateWaterfall(false);
          }
        } else {
          this.valveTurnProgress = Math.max(0, this.valveTurnProgress - dt * 0.25);
        }
        promptProgress = this.valveTurnProgress;
      }
    }

    // 3. Pagoda Summit Wind Bell Finale
    if (this.waterfallActivated && !this.summitReached) {
      const dBell = p.distanceTo(LANDMARKS.pagodaBellPos);
      if (dBell < 4.5) {
        promptLabel = isTouch ? '点击「风钟」敲响司风古塔风钟' : '按 E 敲响司风古塔风钟';
        touchActionLabel = '风钟';
        if (input.interactHeld) {
          this.summitReached = true;
          this.sound.playWaterfallAwakenChord();
          this.cutsceneKind = 'summit';
          this.cutsceneTimer = 2.6;
          this.saveCheckpoint();
          this.hud.showToast('司风古塔风钟长鸣！云海季风重归通途', 4.2);
          setTimeout(() => {
            this.hud.showVictory(this.elapsedPlaySec, this.getCollectedCount(), this.chimes.length);
          }, 1900);
        }
      }
    }

    this.hud.setInteractPrompt(promptLabel, promptProgress, touchActionLabel);

    // 4. Dynamic Zone & Objective Guidance (weight elevation so stacked terraces like Isle 2 Upper resolve accurately!)
    let zoneName = '云海风道';
    let bestZoneScore = Infinity;
    for (const isl of WORLD_ISLANDS) {
      if (!isl.isMain) continue;
      const dHoriz = Math.hypot(p.x - isl.center.x, p.z - isl.center.z);
      if (dHoriz < Math.max(isl.radiusX, isl.radiusZ) + 2) {
        const score = Math.abs(p.y - isl.topY) * 2.5 + dHoriz * 0.25;
        if (score < bestZoneScore) {
          bestZoneScore = score;
          zoneName = isl.name;
        }
      }
    }

    if (!this.waterfallActivated) {
      if (p.z > 10) {
        this.hud.setObjective(
          isTouch ? '过石桥跃崖，双点「跃/鸢」展鸢飞往水车崖' : '穿行迎风坪过石桥，跃崖按 Space 展鸢飞往水车崖',
          zoneName
        );
      } else if (p.y < 17) {
        this.hud.setObjective('攀爬悬木脚手架（或绕东翼风道滑翔）登上水车崖顶', zoneName);
      } else {
        this.hud.setObjective(
          isTouch ? '前往水车旁按住「风阀」，贯通悬瀑' : '前往水车旁按住 E 转动铜风阀，贯通悬瀑',
          zoneName
        );
      }
    } else if (!this.summitReached) {
      this.hud.setObjective('跃入悬瀑热气流，穿越风铃加速环登临司风古塔', zoneName);
    } else {
      this.hud.setObjective(`云海季风已苏醒 · 自由环岛滑翔（风鸣片 ${this.getCollectedCount()}/${this.chimes.length}）`, zoneName);
    }

    // Contextual micro-hints (desktop only; hidden automatically on coarse-pointer touch devices)
    if (this.player.mode === 'glide') {
      this.hud.setBottomHint('滑翔中：A/D 转向 · 乘热气流爬升 · 再按 Space 收鸢降落');
    } else if (this.player.mode === 'climb') {
      this.hud.setBottomHint('攀爬中：W/S 上下攀援 · 注意右侧气韵环 · Space 蹬崖跃离');
    } else if (p.z < 20 && p.z > 10) {
      this.hud.setBottomHint('跃下展鸢崖后，在空中再次按 Space 展开竹鸢！');
    } else {
      this.hud.setBottomHint('WASD 移动 · Space 跳跃/展鸢滑翔 · Shift 疾跑 · 鼠标拖动环视');
    }

    // Stamina ring visibility
    const showStamina = this.player.mode === 'climb' || this.player.stamina < 0.96;
    this.hud.setStamina(this.player.stamina, showStamina);
  }

  private getCameraShotPreset(name: string): { pos: THREE.Vector3; look: THREE.Vector3; fov: number } | null {
    const shots: Record<string, { pos: THREE.Vector3; look: THREE.Vector3; fov: number }> = {
      // Hero Title & LookDev Framing: Full heroic A-Yuan from hat to boots foreground right, turquoise pool left, floating cliffs + Pagoda towering!
      title: { pos: new THREE.Vector3(-2.3, 2.75, 55.6), look: new THREE.Vector3(-0.3, 6.2, -16.0), fov: 50 },
      lookdev_hero: { pos: new THREE.Vector3(-2.1, 2.70, 55.5), look: new THREE.Vector3(-0.2, 6.4, -18.0), fov: 50 },
      isle1_meadow: { pos: new THREE.Vector3(9.5, 4.8, 53.5), look: new THREE.Vector3(-2.5, 1.5, 41.0), fov: 50 },
      pool_ripples: { pos: new THREE.Vector3(-1.5, 3.2, 48.8), look: new THREE.Vector3(-7.4, 0.4, 42.2), fov: 46 },
      ayuan_closeup: {
        pos: this.player.position.clone().add(new THREE.Vector3(-1.75, 1.48, 2.25)),
        look: this.player.position.clone().add(new THREE.Vector3(0, 1.02, 0)),
        fov: 40,
      },
      glide_chasm: { pos: new THREE.Vector3(9.5, 13.5, 11.5), look: new THREE.Vector3(-1.0, 9.8, -12.0), fov: 54 },
      climb_scaffold: { pos: new THREE.Vector3(5.8, 15.0, -4.5), look: new THREE.Vector3(-1.5, 14.5, -13.0), fov: 50 },
      waterwheel_pre: { pos: new THREE.Vector3(6.5, 24.5, -14.5), look: new THREE.Vector3(-5.8, 21.5, -25.0), fov: 48 },
      waterfall_active: { pos: new THREE.Vector3(16.5, 21.5, -56.5), look: new THREE.Vector3(-5.5, 12.8, -38.5), fov: 54 },
      pagoda_summit: { pos: new THREE.Vector3(-12.5, 36.5, -56.5), look: new THREE.Vector3(0, 38.5, -81.0), fov: 48 },
    };
    return shots[name] ?? null;
  }

  private updateCamera(dt: number): void {
    const step = Math.min(dt, 0.05);

    // 1. Deterministic LookDev / QA Camera Override
    if (this.forcedCameraShot) {
      const preset = this.getCameraShotPreset(this.forcedCameraShot);
      if (preset) {
        this.camera.position.copy(preset.pos);
        this.camera.fov = preset.fov;
        this.camera.updateProjectionMatrix();
        this.camera.lookAt(preset.look);
        return;
      }
    }

    // 2. Title Screen Living Vista Camera (gentle breathing drift)
    if (!this.playing) {
      const p = this.getCameraShotPreset('title')!;
      const swayX = Math.sin(this.totalTime * 0.25) * 0.9;
      const swayY = Math.cos(this.totalTime * 0.2) * 0.3;
      this.camera.position.set(p.pos.x + swayX, p.pos.y + swayY, p.pos.z);
      this.camera.fov = p.fov;
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(p.look);
      return;
    }

    // 3. Choreographed In-Game Cutscenes (Intro / Waterfall Awakening / Summit)
    if (this.cutsceneTimer > 0) {
      this.cutsceneTimer = Math.max(0, this.cutsceneTimer - step);
      if (this.cutsceneKind === 'intro') {
        const t = 1.0 - this.cutsceneTimer / 2.4;
        const ease = 1 - Math.pow(1 - t, 3);
        const startPos = new THREE.Vector3(-6, 8.5, 62);
        const endPos = this.player.position.clone().add(new THREE.Vector3(0, 3.2, 7.6));
        this.camera.position.lerpVectors(startPos, endPos, ease);
        this.camera.lookAt(this.player.position.clone().add(new THREE.Vector3(0, 1.8, -8)));
        return;
      }
      if (this.cutsceneKind === 'waterfall') {
        const t = 1.0 - this.cutsceneTimer / 3.8;
        const p0 = new THREE.Vector3(5.5, 25.0, -17.0);
        const p1 = new THREE.Vector3(17.5, 21.0, -47.0);
        this.camera.position.lerpVectors(p0, p1, Math.min(1, t * 1.15));
        const look0 = new THREE.Vector3(-7.2, 22.0, -24.0);
        const look1 = new THREE.Vector3(-6.0, 11.5, -36.5);
        this.camera.lookAt(look0.lerp(look1, t));
        return;
      }
      if (this.cutsceneKind === 'summit') {
        const t = 1.0 - this.cutsceneTimer / 2.6;
        const ang = -0.4 + t * 0.9;
        this.camera.position.set(Math.sin(ang) * 18, 38 + t * 5, -78 + Math.cos(ang) * 20);
        this.camera.lookAt(0, 38, -81);
        return;
      }
    }

    // 4. Spring-Damped Third-Person Adventure Camera with Dynamic Glide FOV
    const isGliding = this.player.mode === 'glide';
    const desiredDist = isGliding ? 8.8 : 6.9;
    this.camDistance = THREE.MathUtils.lerp(this.camDistance, desiredDist, step * 4.0);
    this.targetFov = isGliding ? 60 : 52;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.targetFov, step * 4.5);
    this.camera.updateProjectionMatrix();

    const horizDist = Math.cos(this.camPitch) * this.camDistance;
    const vertDist = Math.sin(this.camPitch) * this.camDistance + 2.1;
    const desiredPos = new THREE.Vector3(
      this.player.position.x + Math.sin(this.camYaw) * horizDist,
      this.player.position.y + vertDist,
      this.player.position.z + Math.cos(this.camYaw) * horizDist
    );

    // Keep camera above ground terrain (anti-clipping!)
    const camGround = this.terrain.sampleHeight(desiredPos.x, desiredPos.z);
    if (camGround && desiredPos.y < camGround.y + 1.1) {
      desiredPos.y = camGround.y + 1.1;
    }

    this.camCurrentPos.lerp(desiredPos, Math.min(1, step * 9.5));
    const lookTarget = new THREE.Vector3(
      this.player.position.x - Math.sin(this.camYaw) * 2.2,
      this.player.position.y + 2.35,
      this.player.position.z - Math.cos(this.camYaw) * 2.2
    );
    this.camCurrentLook.lerp(lookTarget, Math.min(1, step * 12.0));

    // Optional subtle camera shake (respects reducedMotion accessibility setting!)
    if (this.shakeTime > 0 && !this.reducedMotion) {
      this.shakeTime = Math.max(0, this.shakeTime - step);
      const amp = this.shakeTime * 0.25;
      this.camera.position.set(
        this.camCurrentPos.x + (Math.random() - 0.5) * amp,
        this.camCurrentPos.y + (Math.random() - 0.5) * amp,
        this.camCurrentPos.z + (Math.random() - 0.5) * amp
      );
    } else {
      this.camera.position.copy(this.camCurrentPos);
    }

    this.camera.lookAt(this.camCurrentLook);
  }

  private registerDebugHooks(): void {
    window.__QINGLAN__ = {
      startGame: (skipIntro = false) => this.startPlay(false, skipIntro),
      resetWorld: () => {
        this.waterfallActivated = false;
        this.waterfallFlow = 0.08;
        this.nature.setWaterfallFlow(0.08, true);
        this.valveTurnProgress = 0;
        this.summitReached = false;
        this.cutsceneTimer = 0;
        this.cutsceneKind = 'none';
        for (const c of this.chimes) {
          c.collected = false;
          c.mesh.visible = true;
        }
        this.hud.setChimes(0, this.chimes.length);
      },
      setCameraShot: (shotName: string | null) => {
        this.forcedCameraShot = shotName;
        if (shotName === 'lookdev_hero') {
          this.hud.showTitle(false);
          document.getElementById('hud')?.classList.add('hidden');
          document.getElementById('bottom-hint')?.classList.add('hidden');
        }
        this.updateCamera(0.016);
      },
      teleport: (preset: string) => {
        const map: Record<string, { pos: [number, number, number]; yaw: number; glide?: boolean }> = {
          isle1_start: { pos: [0, 0.4, 49.5], yaw: Math.PI },
          pool_wade: { pos: [-7.0, 0.1, 42.5], yaw: Math.PI * 0.75 },
          launch_cliff: { pos: [0, 3.6, 15.2], yaw: Math.PI },
          routeB_pier: { pos: [9.2, 9.6, -11.4], yaw: Math.PI * 0.5 },
          glide_chasm: { pos: [0, 10.5, 4.5], yaw: Math.PI, glide: true },
          climb_scaffold: { pos: [-1.5, 11.8, -10.8], yaw: Math.PI },
          waterwheel: { pos: [-1.1, 19.6, -21.4], yaw: Math.PI * 1.28 },
          waterfall_glide: { pos: [-1.5, 18.8, -45.2], yaw: Math.PI, glide: true },
          pagoda_summit: { pos: [0, 30.2, -68.0], yaw: Math.PI },
          pagoda_bell: { pos: [0, 30.2, -70.8], yaw: Math.PI },
        };
        const t = map[preset];
        if (!t) return;
        this.cutsceneTimer = 0;
        this.cutsceneKind = 'none';
        this.player.resetPoseAt(new THREE.Vector3(...t.pos), t.yaw, Boolean(t.glide));
        if (preset === 'pool_wade') {
          this.nature.addPoolRipple(-7.0, 42.5, this.totalTime);
          this.nature.addPoolRipple(-6.2, 41.8, this.totalTime - 0.5);
        }
        if (preset === 'climb_scaffold') {
          this.player.activeClimbWall = this.terrain.climbWalls[0] ?? null;
          this.player.mode = 'climb';
        }
      },
      activateWaterfall: (instant = true) => this.activateWaterfall(instant),
      listCameraShots: () => [
        'title',
        'lookdev_hero',
        'isle1_meadow',
        'pool_ripples',
        'ayuan_closeup',
        'glide_chasm',
        'climb_scaffold',
        'waterwheel_pre',
        'waterfall_active',
        'pagoda_summit',
      ],
      getTelemetry: () => {
        const avgFps =
          this.fpsSamples.length > 0
            ? Math.round(this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length)
            : 60;
        return {
          ready: this.ready,
          mode: this.forcedCameraShot ?? (this.playing ? 'play' : 'title'),
          playing: this.playing,
          paused: this.paused,
          fps: avgFps,
          drawCalls: this.lastSceneCalls,
          triangles: this.lastSceneTriangles,
          playerPos: [
            Number(this.player.position.x.toFixed(2)),
            Number(this.player.position.y.toFixed(2)),
            Number(this.player.position.z.toFixed(2)),
          ],
          playerState: this.player.mode,
          stamina: Number(this.player.stamina.toFixed(2)),
          chimesCollected: this.getCollectedCount(),
          chimesTotal: this.chimes.length,
          waterfallActivated: this.waterfallActivated,
          waterfallFlow: Number(this.waterfallFlow.toFixed(2)),
          summitReached: this.summitReached,
          playerInRock: this.terrain.isInsideIslandRock(this.player.position.x, this.player.position.y, this.player.position.z),
          rockClipEvents: this.player.rockClipEvents,
          rockClipMaxDepth: Number(this.player.rockClipMaxDepth.toFixed(2)),
          consoleErrors: this.consoleErrors,
        };
      },
    };
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (dt > 0.0001) {
      this.fpsSamples.push(1 / dt);
      if (this.fpsSamples.length > 45) this.fpsSamples.shift();
    }

    if (!this.paused) {
      this.totalTime += dt;
      this.skyClouds.update(this.totalTime, dt);

      const targetFlow = this.waterfallActivated ? 1.0 : 0.08;
      this.waterfallFlow = THREE.MathUtils.lerp(this.waterfallFlow, targetFlow, Math.min(1, dt * 1.4));
      this.nature.update(this.totalTime, dt);

      // Rotate giant wooden waterwheel steadily once awakened (or gentle creak before)
      if (this.wheelRotor) {
        const spinSpeed = this.waterfallActivated ? 1.45 : 0.06;
        this.wheelRotor.rotation.x -= dt * spinSpeed;
      }

      // Gently sway summit wind bell
      if (this.pagodaBellGroup) {
        const bell = this.pagodaBellGroup.getObjectByName('SummitWindBell');
        if (bell) {
          bell.rotation.z = Math.sin(this.totalTime * (this.summitReached ? 4.2 : 1.6)) * (this.summitReached ? 0.22 : 0.06);
        }
      }

      if (this.playing) {
        this.elapsedPlaySec += dt;
        const input = this.cutsceneTimer > 0 ? { moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false, sprintHeld: false, interactHeld: false } : this.readPlayerInput();

        this.player.update(
          dt,
          this.totalTime,
          input,
          this.camYaw,
          this.terrain,
          this.nature,
          this.sound,
          this.waterfallFlow,
          () => {
            if (!this.reducedMotion) this.shakeTime = 0.22;
            this.hud.showToast('穿越风铃加速环！乘风破云！', 1.6);
          },
          () => {
            this.hud.showToast('云海御风托回安全崖坪', 2.0);
          }
        );

        this.updateInteractionsAndObjectives(dt, input);
        const speed = this.player.velocity.length();
        const distWf = this.player.position.distanceTo(LANDMARKS.waterfallTop);
        this.sound.updateAmbience(speed, this.player.mode === 'glide', this.waterfallFlow, distWf);
      } else {
        // Keep A-Yuan's scarf & idle breathing alive on title / LookDev shots!
        this.player.update(
          dt,
          this.totalTime,
          { moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false, sprintHeld: false, interactHeld: false },
          this.camYaw,
          this.terrain,
          this.nature,
          this.sound,
          this.waterfallFlow
        );
      }

      this.hud.update(dt);
    }

    // Move directional shadow frustum cleanly centered around player
    this.sunLight.target.position.copy(this.player.position);
    this.sunLight.position.copy(this.player.position).addScaledVector(RENDER_BUDGET.sunDirection, 78);

    this.updateCamera(dt);
    this.composer.render();
  };
}
