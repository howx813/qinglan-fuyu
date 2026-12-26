import * as THREE from 'three';

/**
 * Frozen Art & Tech Bible color palette and lighting constants for 《青岚浮屿》.
 * Strictly calibrated to prevent HDR washout (exposure 0.96, Bloom threshold 1.18).
 */
export const PALETTE = {
  // Sky & Atmosphere (60% primary family)
  skyZenith: 0x165e98,
  skyMid: 0x4898c8,
  skyHorizon: 0xbfe0e6,
  fogColor: 0xa2cde0,

  // Sun & Lighting
  sunColor: 0xffe8be,
  hemiSky: 0x5eaee0,
  hemiGround: 0x264234,

  // Grass & Foliage
  grassRoot: 0x124432,
  grassMid: 0x2c824e,
  grassTip: 0x8ec448,

  // Stratified Floating Cliff Rock (30% secondary family)
  cliffSun: 0x8e7758,
  cliffSlate: 0x445a6e,
  cliffShadow: 0x203244,
  timberCedar: 0x80502e,
  timberDark: 0x4a2c17,

  // Cloud Sea
  cloudTop: 0xdcdbd4,
  cloudShadow: 0x567ba4,

  // Accents & Gameplay Signifiers (10% accent family)
  vermilion: 0xd8432e,
  jadeWind: 0x24d6c0,
  chimeGold: 0xf4b844,
  poolShallow: 0x2eb6b2,
  poolDeep: 0x186a84,
} as const;

export const RENDER_BUDGET = {
  exposure: 0.84,
  bloomThreshold: 1.38,
  bloomStrength: 0.22,
  bloomRadius: 0.38,
  sunDirection: new THREE.Vector3(0.56, 0.68, 0.46).normalize(),
  sunIntensity: 1.72,
  hemiIntensity: 0.48,
  envMapIntensity: 0.24,
} as const;

export interface IslandSpec {
  id: string;
  name: string;
  center: THREE.Vector3;
  radiusX: number;
  radiusZ: number;
  topY: number;
  depth: number;
  seed: number;
  isMain: boolean;
}

export const WORLD_ISLANDS: IslandSpec[] = [
  // Isle 1: Wind-Greeting Terrace (Start)
  {
    id: 'isle1',
    name: '迎风坪',
    center: new THREE.Vector3(0, 0, 40),
    radiusX: 21,
    radiusZ: 20,
    topY: 0,
    depth: 22,
    seed: 1.3,
    isMain: true,
  },
  // Isle 1 Launch Cliff Spur (connected by arch bridge)
  {
    id: 'isle1_spur',
    name: '展鸢崖',
    center: new THREE.Vector3(0, 3.2, 16),
    radiusX: 8.5,
    radiusZ: 7.5,
    topY: 3.2,
    depth: 17,
    seed: 2.7,
    isMain: true,
  },
  // Isle 2 Lower Pier (Landing & Route Split)
  {
    id: 'isle2_lower',
    name: '悬木下坪',
    center: new THREE.Vector3(0, 8.5, -10),
    radiusX: 12.5,
    radiusZ: 10.5,
    topY: 8.5,
    depth: 22,
    seed: 4.1,
    isMain: true,
  },
  // Isle 2 Upper Waterwheel & Wind Valve Terrace
  {
    id: 'isle2_upper',
    name: '水车风阀崖',
    center: new THREE.Vector3(-2, 19.5, -26),
    radiusX: 15.5,
    radiusZ: 13.5,
    topY: 19.5,
    depth: 29,
    seed: 5.9,
    isMain: true,
  },
  // Isle 2 Side Glide Outcrop (Route B Wind Canyon)
  {
    id: 'isle2_east',
    name: '东翼风台',
    center: new THREE.Vector3(17, 13.0, -21),
    radiusX: 6.5,
    radiusZ: 6.5,
    topY: 13.0,
    depth: 18,
    seed: 7.4,
    isMain: true,
  },
  // Isle 3 Grand Wind-Steward Pagoda Summit
  {
    id: 'isle3_summit',
    name: '司风古塔巅',
    center: new THREE.Vector3(0, 30.0, -76),
    radiusX: 20.0,
    radiusZ: 19.0,
    topY: 30.0,
    depth: 42,
    seed: 9.2,
    isMain: true,
  },
  // Distant Decorative Floating Spires (Vista Framing)
  { id: 'spire_1', name: '', center: new THREE.Vector3(-48, 16, 12), radiusX: 9, radiusZ: 8, topY: 16, depth: 28, seed: 11.1, isMain: false },
  { id: 'spire_2', name: '', center: new THREE.Vector3(52, 22, 6), radiusX: 11, radiusZ: 9, topY: 22, depth: 34, seed: 12.6, isMain: false },
  { id: 'spire_3', name: '', center: new THREE.Vector3(-56, 28, -54), radiusX: 13, radiusZ: 11, topY: 28, depth: 42, seed: 14.3, isMain: false },
  { id: 'spire_4', name: '', center: new THREE.Vector3(58, 34, -62), radiusX: 12, radiusZ: 10, topY: 34, depth: 45, seed: 16.8, isMain: false },
  { id: 'spire_5', name: '', center: new THREE.Vector3(-34, 44, -118), radiusX: 16, radiusZ: 14, topY: 44, depth: 56, seed: 19.2, isMain: false },
  { id: 'spire_6', name: '', center: new THREE.Vector3(42, 48, -125), radiusX: 18, radiusZ: 15, topY: 48, depth: 60, seed: 21.5, isMain: false },
  { id: 'spire_7', name: '', center: new THREE.Vector3(-24, 14, -46), radiusX: 5.5, radiusZ: 5.0, topY: 14, depth: 16, seed: 23.4, isMain: false },
  { id: 'spire_8', name: '', center: new THREE.Vector3(26, 25, -52), radiusX: 6.2, radiusZ: 5.8, topY: 25, depth: 20, seed: 25.1, isMain: false },
  { id: 'spire_9', name: '', center: new THREE.Vector3(38, 8, 42), radiusX: 8.5, radiusZ: 7.5, topY: 8, depth: 22, seed: 27.7, isMain: false },
  { id: 'spire_10', name: '', center: new THREE.Vector3(-42, 6, 48), radiusX: 9.5, radiusZ: 8.5, topY: 6, depth: 24, seed: 29.3, isMain: false },
];

export const LANDMARKS = {
  playerStart: new THREE.Vector3(0, 0.4, 49.5),
  poolCenter: new THREE.Vector3(-7.2, 0.12, 42.5),
  poolHalfSize: new THREE.Vector2(4.6, 3.8),
  bridgePos: new THREE.Vector3(0, 1.35, 25.8),
  waterwheelPos: new THREE.Vector3(-7.2, 19.5, -23.5),
  valvePos: new THREE.Vector3(-2.6, 19.5, -22.3),
  waterfallTop: new THREE.Vector3(-7.2, 19.4, -40.4),
  pagodaPos: new THREE.Vector3(0, 30.0, -81.0),
  pagodaBellPos: new THREE.Vector3(0, 31.8, -71.5),
} as const;
