import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LANDMARKS, WORLD_ISLANDS } from '../src/config/palette';
import { createTerrainSystem, islandEdgeFactor } from '../src/world/terrain';

describe('Qinglan Floating Isles Terrain & Landmarks', () => {
  const terrain = createTerrainSystem();

  it('samples valid ground height at player start on Isle 1', () => {
    const hit = terrain.sampleHeight(LANDMARKS.playerStart.x, LANDMARKS.playerStart.z);
    expect(hit).not.toBeNull();
    expect(hit?.islandId).toBe('isle1');
    expect(hit?.surface).toBe('grass');
  });

  it('detects shallow turquoise pool water inside pool bounds', () => {
    expect(terrain.isInsidePool(LANDMARKS.poolCenter.x, LANDMARKS.poolCenter.z)).toBe(true);
    const hit = terrain.sampleHeight(LANDMARKS.poolCenter.x, LANDMARKS.poolCenter.z);
    expect(hit?.surface).toBe('water');
  });

  it('exposes two non-overlapping climb walls on Isle 2 scaffolding', () => {
    expect(terrain.climbWalls.length).toBe(2);
    expect(terrain.climbWalls[0].maxY).toBeLessThan(terrain.climbWalls[1].maxY);
  });

  it('places waterwheel and wind valve on Isle 2 upper terrace', () => {
    const valveHit = terrain.sampleHeight(LANDMARKS.valvePos.x, LANDMARKS.valvePos.z);
    expect(valveHit).not.toBeNull();
    expect(valveHit?.y).toBeGreaterThan(18.5);
  });

  it('places pagoda summit cleanly on Isle 3', () => {
    const hit = terrain.sampleHeight(LANDMARKS.pagodaBellPos.x, LANDMARKS.pagodaBellPos.z);
    expect(hit).not.toBeNull();
    expect(hit?.islandId).toBe('isle3_summit');
    expect(hit?.y).toBeGreaterThan(29.0);
  });

  it('keeps grass spawn points outside pool and within island boundaries', () => {
    const pts = terrain.getGrassSpawnPoints(500);
    expect(pts.length).toBeGreaterThan(200);
    for (const pt of pts) {
      expect(terrain.isInsidePool(pt.x, pt.z)).toBe(false);
    }
    const isle1 = WORLD_ISLANDS[0];
    expect(islandEdgeFactor(isle1, isle1.center.x, isle1.center.z)).toBe(0);
  });

  it('keeps route B east thermal column in open canyon air and rejects cliff-side penetration', () => {
    const mainIslands = WORLD_ISLANDS.filter((i) => i.isMain);
    const thermalCenter = { x: 26.0, z: -13.5, radius: 4.5 };
    for (let a = 0; a < 24; a++) {
      for (const rr of [0, 0.5, 1]) {
        const ang = (a / 24) * Math.PI * 2;
        const x = thermalCenter.x + Math.cos(ang) * thermalCenter.radius * rr;
        const z = thermalCenter.z + Math.sin(ang) * thermalCenter.radius * rr;
        for (const isl of mainIslands) {
          expect(islandEdgeFactor(isl, x, z)).toBeGreaterThan(1.04);
        }
      }
    }

    // An airborne point inside Isle 2 East cliff must be detected and pushed back out
    const inside = { x: 15, y: 10, z: -22 };
    expect(terrain.isInsideIslandRock(inside.x, inside.y, inside.z)).toBe(true);
    const pos = new THREE.Vector3(inside.x, inside.y, inside.z);
    const hit = terrain.resolveAirborneRockCollision(pos);
    expect(hit).not.toBeNull();
    expect(hit!.islandId).toBe('isle2_east');
    expect(hit!.depth).toBeGreaterThan(0.5);
    expect(terrain.isInsideIslandRock(pos.x, pos.y, pos.z)).toBe(false);
  });

  it('keeps south arch bridge approach step-up within walkable threshold and preserves ground below overhead decks', () => {
    const preBridge = terrain.sampleHeight(0, 31.65);
    const bridgeEntry = terrain.sampleHeight(0, 31.55);
    expect(preBridge).not.toBeNull();
    expect(bridgeEntry).not.toBeNull();
    expect(bridgeEntry!.y - preBridge!.y).toBeLessThan(0.5);

    // Standing on Isle 2 Lower Pier (Y~8.5) under mid scaffold deck (Y~14.17) must still resolve lower pier when maxY is bounded
    const underDeck = terrain.sampleHeight(-1.5, -12.0, 10.0);
    expect(underDeck).not.toBeNull();
    expect(underDeck!.islandId).toBe('isle2_lower');
    expect(underDeck!.y).toBeLessThan(10.0);
  });
});
