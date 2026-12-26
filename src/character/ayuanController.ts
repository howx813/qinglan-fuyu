import * as THREE from 'three';
import { LANDMARKS, PALETTE } from '../config/palette';
import { ClimbWall, TerrainSystem } from '../world/terrain';
import { LivingNatureSystem } from '../shaders/livingNature';
import { VerletScarf } from './scarfPhysics';
import { SoundEngine } from '../audio/soundEngine';

export type PlayerMode = 'idle' | 'run' | 'jump' | 'glide' | 'climb';

export interface PlayerInput {
  moveX: number; // -1..1
  moveZ: number; // -1..1 (forward = -1 or +1 relative to camera)
  jumpPressed: boolean;
  jumpHeld: boolean;
  sprintHeld: boolean;
  interactHeld: boolean;
}

export class AYuanController {
  public readonly root = new THREE.Group();
  public readonly position = LANDMARKS.playerStart.clone();
  public readonly velocity = new THREE.Vector3();
  public yaw = Math.PI; // Facing -Z (north, directly toward Wind Pagoda!)
  public mode: PlayerMode = 'idle';
  public stamina = 1.0; // 0..1 Wind Breath (气韵)
  public grounded = true;
  public currentSurface: 'grass' | 'stone' | 'water' | 'wood' = 'grass';
  public lastSafeCheckpoint = LANDMARKS.playerStart.clone();
  public activeClimbWall: ClimbWall | null = null;

  // Articulated rig references from ayuan.glb
  private model: THREE.Object3D | null = null;
  private hips: THREE.Object3D | null = null;
  private torso: THREE.Object3D | null = null;
  private armL: THREE.Object3D | null = null;
  private armR: THREE.Object3D | null = null;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private kitePack: THREE.Object3D | null = null;
  private kiteWingL: THREE.Object3D | null = null;
  private kiteWingR: THREE.Object3D | null = null;
  private scarfAnchor: THREE.Object3D | null = null;

  public readonly scarf = new VerletScarf();
  public readonly dropShadowRing: THREE.Mesh;

  // Platforming juice timers
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private kiteOpenAmount = 0; // 0 folded on back -> 1 spread wide!
  private animPhase = 0;
  private stepCooldown = 0;
  private rippleCooldown = 0;
  private landingSquash = 0;
  private outOfBoundsTimer = 0;
  private boostCooldowns = new Map<string, number>();
  public rockClipEvents = 0;
  public rockClipMaxDepth = 0;

  private readonly tmpWorldAnchor = new THREE.Vector3();
  private readonly tmpBack = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.root.name = 'PlayerAYuan';
    this.root.position.copy(this.position);
    scene.add(this.root);
    scene.add(this.scarf.mesh);

    // Crisp ground drop-shadow / landing aim ring beneath A-Yuan when airborne
    const ringGeo = new THREE.RingGeometry(0.32, 0.56, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x0f2c3c,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.dropShadowRing = new THREE.Mesh(ringGeo, ringMat);
    scene.add(this.dropShadowRing);
  }

  public attachModel(glbRoot: THREE.Object3D): void {
    this.model = glbRoot;
    glbRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    this.root.add(glbRoot);

    this.hips = glbRoot.getObjectByName('Hips') ?? null;
    this.torso = glbRoot.getObjectByName('Torso') ?? null;
    this.armL = glbRoot.getObjectByName('ArmL') ?? null;
    this.armR = glbRoot.getObjectByName('ArmR') ?? null;
    this.legL = glbRoot.getObjectByName('LegL') ?? null;
    this.legR = glbRoot.getObjectByName('LegR') ?? null;
    this.kitePack = glbRoot.getObjectByName('KitePack') ?? null;
    this.kiteWingL = glbRoot.getObjectByName('KiteWingL') ?? null;
    this.kiteWingR = glbRoot.getObjectByName('KiteWingR') ?? null;
    this.scarfAnchor = glbRoot.getObjectByName('ScarfAnchor') ?? null;

    this.resetPoseAt(this.position, Math.PI);
  }

  public resetPoseAt(pos: THREE.Vector3, yawRad: number, gliding = false): void {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
    this.yaw = yawRad;
    this.activeClimbWall = null;
    this.grounded = !gliding;
    this.mode = gliding ? 'glide' : 'idle';
    this.kiteOpenAmount = gliding ? 1.0 : 0.0;
    this.stamina = 1.0;
    this.outOfBoundsTimer = 0;
    this.boostCooldowns.clear();
    if (!gliding) {
      this.lastSafeCheckpoint.copy(pos);
    } else if (pos.z < -40) {
      this.lastSafeCheckpoint.set(-5.8, 19.6, -37.5);
    }
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0);
    this.root.updateMatrixWorld(true);

    this.getScarfWorldAnchor(this.tmpWorldAnchor);
    this.tmpBack.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.scarf.reset(this.tmpWorldAnchor, this.tmpBack);
  }

  private getScarfWorldAnchor(out: THREE.Vector3): THREE.Vector3 {
    if (this.scarfAnchor) {
      this.scarfAnchor.getWorldPosition(out);
    } else {
      out.set(this.position.x, this.position.y + 1.15, this.position.z);
    }
    return out;
  }

  public update(
    dt: number,
    time: number,
    input: PlayerInput,
    cameraYaw: number,
    terrain: TerrainSystem,
    nature: LivingNatureSystem,
    sound: SoundEngine,
    waterfallFlow: number,
    onBoostRing?: () => void,
    onCloudSeaRescue?: () => void
  ): void {
    const step = Math.min(dt, 0.04);

    // Tick boost ring cooldowns
    for (const [id, cd] of this.boostCooldowns) {
      if (cd <= step) this.boostCooldowns.delete(id);
      else this.boostCooldowns.set(id, cd - step);
    }

    if (input.jumpPressed) {
      this.jumpBufferTimer = 0.15;
    } else {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - step);
    }

    // Compute camera-relative desired movement vector on XZ plane
    const fwdX = -Math.sin(cameraYaw);
    const fwdZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);

    let wishX = rightX * input.moveX + fwdX * input.moveZ;
    let wishZ = rightZ * input.moveX + fwdZ * input.moveZ;
    const wishMag = Math.hypot(wishX, wishZ);
    if (wishMag > 0.001) {
      wishX /= Math.max(1, wishMag);
      wishZ /= Math.max(1, wishMag);
    }

    // =========================================================================
    // CLIMB MODE (Timber scaffolding & chalked cliff grips)
    // =========================================================================
    if (this.mode === 'climb' && this.activeClimbWall) {
      const wall = this.activeClimbWall;
      this.grounded = false;
      this.velocity.set(0, 0, 0);

      // Vertical & lateral climb speed
      const climbUp = input.moveZ * 3.8;
      const climbSide = input.moveX * 2.5;
      this.position.y += climbUp * step;
      this.position.x = THREE.MathUtils.clamp(
        this.position.x + climbSide * step,
        wall.center.x - wall.halfWidth,
        wall.center.x + wall.halfWidth
      );
      this.position.z = wall.center.z + 0.35;
      this.yaw = Math.PI; // Face cliff wall (-Z)

      // Drain Wind Breath stamina while actively moving on cliff
      if (Math.abs(climbUp) > 0.2 || Math.abs(climbSide) > 0.2) {
        this.stamina = Math.max(0, this.stamina - step * 0.14);
        this.animPhase += step * 8.5;
        this.stepCooldown -= step;
        if (this.stepCooldown <= 0) {
          sound.playFootstep('wood');
          this.stepCooldown = 0.32;
        }
      }

      // Mantle over the top lip cleanly!
      if (this.position.y >= wall.maxY - 0.15) {
        this.position.copy(wall.topLandingPos);
        this.velocity.set(0, 3.2, -3.4);
        this.activeClimbWall = null;
        this.mode = 'jump';
        sound.playJump(false);
      } else if (this.jumpBufferTimer > 0) {
        // Leap off wall backward or upward
        this.jumpBufferTimer = 0;
        this.velocity.set(0, 7.6, 4.2);
        this.activeClimbWall = null;
        this.mode = 'jump';
        sound.playJump(false);
      } else if (this.position.y < wall.minY - 0.1 || this.stamina <= 0.01) {
        // Release climb
        this.activeClimbWall = null;
        this.mode = 'jump';
      }
    } else {
      // =========================================================================
      // GROUNDED / AIRBORNE / BAMBOO-KITE GLIDE PHYSICS
      // =========================================================================
      if (this.grounded) {
        this.coyoteTimer = 0.14;
        this.stamina = Math.min(1.0, this.stamina + step * 0.42);
      } else {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - step);
      }

      // Jump or Mid-Air Bamboo Kite Toggle
      if (this.jumpBufferTimer > 0) {
        if (this.coyoteTimer > 0) {
          this.velocity.y = 9.4;
          this.grounded = false;
          this.coyoteTimer = 0;
          this.jumpBufferTimer = 0;
          this.mode = 'jump';
          sound.playJump(false);
        } else if (!this.grounded && this.mode !== 'glide') {
          // Deploy Bamboo Kite mid-air!
          this.mode = 'glide';
          this.jumpBufferTimer = 0;
          this.velocity.y = Math.max(this.velocity.y, -0.6);
          // Give gentle forward impulse when snapping open kite
          const spd = Math.hypot(this.velocity.x, this.velocity.z);
          if (spd < 9.5) {
            this.velocity.x = Math.sin(this.yaw) * 10.5;
            this.velocity.z = Math.cos(this.yaw) * 10.5;
          }
          sound.playJump(true);
        } else if (this.mode === 'glide') {
          // Fold kite to dive faster
          this.mode = 'jump';
          this.jumpBufferTimer = 0;
        }
      }

      if (this.mode === 'glide') {
        // Aerodynamic Bamboo Kite Gliding
        const overSummitApproach =
          waterfallFlow >= 0.35 &&
          this.position.z <= -63.0 &&
          this.position.z >= -94.0 &&
          Math.abs(this.position.x) <= 16.5 &&
          this.position.y >= 29.0 &&
          this.position.y <= 40.5;

        const glideSpeed = overSummitApproach ? 7.6 : 13.8;
        if (wishMag > 0.1) {
          const targetYaw = Math.atan2(wishX, wishZ);
          const diff = Math.atan2(Math.sin(targetYaw - this.yaw), Math.cos(targetYaw - this.yaw));
          this.yaw += diff * Math.min(1, step * 4.2);
        }
        const dirX = Math.sin(this.yaw);
        const dirZ = Math.cos(this.yaw);
        const currHoriz = Math.hypot(this.velocity.x, this.velocity.z);
        const targetHoriz = overSummitApproach
          ? THREE.MathUtils.lerp(currHoriz, glideSpeed, Math.min(1, step * 5.2))
          : Math.max(glideSpeed, currHoriz * (1 - step * 1.35));
        const horizBlend = overSummitApproach ? step * 5.4 : step * 3.8;
        this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, dirX * targetHoriz, Math.min(1, horizBlend));
        this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, dirZ * targetHoriz, Math.min(1, horizBlend));

        // Gentle glide sink rate (-2.15 m/s), smooth flare descent over summit plaza, or thermal lift
        let targetVy = overSummitApproach ? -4.8 : -2.15;
        for (const th of nature.thermals) {
          if (th.requiresWaterfall && waterfallFlow < 0.35) continue;
          const dXZ = Math.hypot(this.position.x - th.position.x, this.position.z - th.position.z);
          if (dXZ < th.radius && this.position.y >= th.position.y - 2 && this.position.y <= th.position.y + th.height) {
            targetVy = th.liftSpeed;
            this.stamina = Math.min(1.0, this.stamina + step * 0.35);
            break;
          }
        }
        const vertBlend = overSummitApproach ? step * 5.6 : step * 4.5;
        this.velocity.y = THREE.MathUtils.lerp(this.velocity.y, targetVy, Math.min(1, vertBlend));

        // Wind-Bell Boost Rings check (speed-capped so final ring delivers player onto Pagoda Plaza instead of overshooting)
        for (const br of nature.boostRings) {
          if (br.requiresWaterfall && waterfallFlow < 0.35) continue;
          if (this.boostCooldowns.has(br.id)) continue;
          if (this.position.distanceTo(br.position) < br.radius + 1.2) {
            this.boostCooldowns.set(br.id, 3.0);
            const isFinalApproachRing = br.id === 'ring_3';
            const impulse = isFinalApproachRing ? 6.5 : 10.5;
            const maxHorizSpeed = isFinalApproachRing ? 16.5 : 22.5;
            this.velocity.addScaledVector(br.direction, impulse);
            const postHoriz = Math.hypot(this.velocity.x, this.velocity.z);
            if (postHoriz > maxHorizSpeed) {
              const s = maxHorizSpeed / postHoriz;
              this.velocity.x *= s;
              this.velocity.z *= s;
            }
            this.velocity.y = isFinalApproachRing
              ? THREE.MathUtils.clamp(this.velocity.y, -1.0, 2.2)
              : Math.max(this.velocity.y, 5.8);
            sound.playWindChime(true);
            onBoostRing?.();
          }
        }
      } else {
        // Ground run / sprint or airborne ballistic control
        const isSprinting = input.sprintHeld && wishMag > 0.1 && this.stamina > 0.08 && this.grounded;
        if (isSprinting) {
          this.stamina = Math.max(0, this.stamina - step * 0.22);
        }
        const maxSpeed = isSprinting ? 10.6 : 7.6;
        const accel = this.grounded ? 14.0 : 5.2;

        const targetVx = wishX * maxSpeed;
        const targetVz = wishZ * maxSpeed;
        this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, targetVx, Math.min(1, step * accel));
        this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, targetVz, Math.min(1, step * accel));

        if (wishMag > 0.12) {
          const targetYaw = Math.atan2(wishX, wishZ);
          const diff = Math.atan2(Math.sin(targetYaw - this.yaw), Math.cos(targetYaw - this.yaw));
          this.yaw += diff * Math.min(1, step * (this.grounded ? 11.5 : 4.5));
        }

        // Gravity (variable jump height when releasing Space early)
        const grav = this.velocity.y > 0 && !input.jumpHeld ? 34.0 : 23.5;
        this.velocity.y -= grav * step;
      }

      // Integrate position
      const prevY = this.position.y;
      this.position.addScaledVector(this.velocity, step);

      // Check Climb Wall Latch when pushing toward a climbable scaffold/cliff
      if (wishZ < -0.25 && this.stamina > 0.15) {
        for (const wall of terrain.climbWalls) {
          const dx = Math.abs(this.position.x - wall.center.x);
          const dz = Math.abs(this.position.z - wall.center.z);
          if (dx < wall.halfWidth && dz < 1.15 && this.position.y >= wall.minY && this.position.y <= wall.maxY - 0.5) {
            this.activeClimbWall = wall;
            this.mode = 'climb';
            this.grounded = false;
            this.velocity.set(0, 0, 0);
            break;
          }
        }
      }

      // Ground / Island Surface Collision Resolution (pass prevY + 1.35 so overhead decks never mask ground below!)
      if (this.mode !== 'climb') {
        const hit = terrain.sampleHeight(this.position.x, this.position.z, prevY + 1.35);
        if (hit && this.position.y <= hit.y + 0.08 && prevY >= hit.y - 1.35 && this.velocity.y <= 0.6) {
          const wasAirborne = !this.grounded;
          this.position.y = hit.y;
          this.velocity.y = 0;
          this.grounded = true;
          this.outOfBoundsTimer = 0;
          this.currentSurface = hit.surface;
          const speedXZ = Math.hypot(this.velocity.x, this.velocity.z);
          this.mode = speedXZ > 0.45 ? 'run' : 'idle';

          if (wasAirborne) {
            this.landingSquash = 0.24;
            sound.playFootstep(hit.surface);
          }
          // Update safe checkpoint when standing solidly on any island
          if (hit.surface !== 'water') {
            this.lastSafeCheckpoint.copy(this.position);
          }
        } else {
          this.grounded = false;
          if (this.mode !== 'glide') this.mode = 'jump';
        }
      }

      // Island cliff-side solid rejection: push airborne player out of rock volume & cancel inward velocity
      if (!this.grounded && this.mode !== 'climb') {
        const rockHit = terrain.resolveAirborneRockCollision(this.position);
        if (rockHit) {
          this.rockClipEvents += 1;
          this.rockClipMaxDepth = Math.max(this.rockClipMaxDepth, rockHit.depth);
          const inward = this.velocity.x * rockHit.normalX + this.velocity.z * rockHit.normalZ;
          if (inward < 0) {
            this.velocity.x -= inward * rockHit.normalX;
            this.velocity.z -= inward * rockHit.normalZ;
          }
        }
      }

      // Cloud-Sea Rescue Updraft (both vertical drop AND horizontal off-archipelago boundary within <= 1.5s!)
      const outsidePlayableBounds =
        this.position.z < -104 ||
        this.position.z > 68 ||
        this.position.x < -36 ||
        this.position.x > 38;
      if (!this.grounded && outsidePlayableBounds) {
        this.outOfBoundsTimer += step;
      } else {
        this.outOfBoundsTimer = 0;
      }

      const hardBoundaryExceeded =
        this.position.y < -12.5 ||
        this.position.z < -118 ||
        Math.abs(this.position.x) > 52;
      if (hardBoundaryExceeded || this.outOfBoundsTimer >= 1.5) {
        this.position.copy(this.lastSafeCheckpoint);
        this.position.y += 2.2;
        this.velocity.set(0, 2.5, 0);
        this.mode = 'glide';
        this.stamina = 1.0;
        this.outOfBoundsTimer = 0;
        sound.playJump(true);
        onCloudSeaRescue?.();
      }
    }

    // Footstep Audio & Shallow Pool Ripples
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && horizSpeed > 1.1) {
      this.stepCooldown -= step;
      if (this.stepCooldown <= 0) {
        sound.playFootstep(this.currentSurface);
        this.stepCooldown = horizSpeed > 9.0 ? 0.24 : 0.34;
      }
    }
    if (this.grounded && terrain.isInsidePool(this.position.x, this.position.z)) {
      this.rippleCooldown -= step;
      if (this.rippleCooldown <= 0 && (horizSpeed > 0.35 || this.landingSquash > 0.05)) {
        nature.addPoolRipple(this.position.x, this.position.z, time);
        this.rippleCooldown = 0.26;
      }
    }

    // Update Living Nature with player coordinates (grass parting!)
    nature.setPlayerState(this.position, this.velocity);

    // Update Ground Drop-Shadow Ring directly underneath A-Yuan
    const below = terrain.sampleHeight(this.position.x, this.position.z, this.position.y + 0.3);
    if (below && this.position.y > below.y + 0.12) {
      const hAbove = this.position.y - below.y;
      this.dropShadowRing.visible = true;
      this.dropShadowRing.position.set(this.position.x, below.y + 0.06, this.position.z);
      const s = THREE.MathUtils.clamp(1.0 + hAbove * 0.04, 1.0, 2.2);
      this.dropShadowRing.scale.setScalar(s);
      (this.dropShadowRing.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(0.48 - hAbove * 0.015, 0.14, 0.48);
    } else {
      this.dropShadowRing.visible = false;
    }

    // =========================================================================
    // PROCEDURAL ARTICULATED RIG ANIMATION (Smooth, Expressive, Stylized!)
    // =========================================================================
    this.landingSquash = Math.max(0, this.landingSquash - step * 1.4);
    const targetKite = this.mode === 'glide' ? 1.0 : 0.0;
    this.kiteOpenAmount = THREE.MathUtils.lerp(this.kiteOpenAmount, targetKite, Math.min(1, step * 10.5));

    this.root.position.copy(this.position);
    this.root.rotation.y = this.yaw;

    // Squash & stretch on landing
    const sqY = 1.0 - this.landingSquash * 0.55;
    const sqXZ = 1.0 + this.landingSquash * 0.28;
    this.root.scale.set(sqXZ, sqY, sqXZ);

    if (this.mode === 'run') {
      this.animPhase += step * (7.2 + horizSpeed * 0.65);
    } else if (this.mode === 'idle') {
      this.animPhase += step * 2.1;
    }

    if (this.hips && this.torso && this.armL && this.armR && this.legL && this.legR) {
      if (this.mode === 'glide') {
        // Heroic airborne gliding posture holding bamboo kite aloft!
        this.hips.position.y = 0.68 + Math.sin(time * 3.2) * 0.03;
        this.torso.rotation.x = 0.28;
        this.torso.rotation.z = THREE.MathUtils.clamp(-input.moveX * 0.24, -0.28, 0.28);
        this.armL.rotation.set(-2.55, 0, -0.32);
        this.armR.rotation.set(-2.55, 0, 0.32);
        this.legL.rotation.set(-0.28 + Math.sin(time * 3.5) * 0.06, 0, 0);
        this.legR.rotation.set(-0.42 - Math.sin(time * 3.5) * 0.06, 0, 0);
      } else if (this.mode === 'climb') {
        const c = Math.sin(this.animPhase);
        this.hips.position.y = 0.64;
        this.torso.rotation.set(-0.08, 0, c * 0.08);
        this.armL.rotation.set(-2.2 + c * 0.55, 0, -0.18);
        this.armR.rotation.set(-2.2 - c * 0.55, 0, 0.18);
        this.legL.rotation.set(-0.35 - c * 0.45, 0, 0);
        this.legR.rotation.set(-0.35 + c * 0.45, 0, 0);
      } else if (this.mode === 'run') {
        const s = Math.sin(this.animPhase);
        this.hips.position.y = 0.64 + Math.abs(Math.cos(this.animPhase)) * 0.07;
        this.torso.rotation.set(0.18 + horizSpeed * 0.014, 0, -s * 0.06);
        this.armL.rotation.set(s * 0.82, 0, -0.14);
        this.armR.rotation.set(-s * 0.82, 0, 0.14);
        this.legL.rotation.set(-s * 0.88, 0, 0);
        this.legR.rotation.set(s * 0.88, 0, 0);
      } else if (this.mode === 'jump') {
        this.hips.position.y = 0.68;
        this.torso.rotation.set(0.10, 0, 0);
        this.armL.rotation.set(-0.75, 0, -0.45);
        this.armR.rotation.set(-0.75, 0, 0.45);
        this.legL.rotation.set(0.35, 0, 0);
        this.legR.rotation.set(-0.25, 0, 0);
      } else {
        // Gentle breathing idle
        const b = Math.sin(this.animPhase);
        this.hips.position.y = 0.64 + b * 0.015;
        this.torso.rotation.set(0.02, 0, 0);
        this.armL.rotation.set(0.06, 0, -0.12 - b * 0.03);
        this.armR.rotation.set(0.06, 0, 0.12 + b * 0.03);
        this.legL.rotation.set(0, 0, 0);
        this.legR.rotation.set(0, 0, 0);
      }
    }

    // Animate Bamboo Swallow Kite folding (on back) <-> unfolding (above shoulders!)
    if (this.kitePack && this.kiteWingL && this.kiteWingR) {
      const k = this.kiteOpenAmount;
      // Folded on back: compact tilted pack; Unfolded: lifted gracefully above head & spread wide!
      this.kitePack.position.set(0, THREE.MathUtils.lerp(0.36, 0.96, k), THREE.MathUtils.lerp(-0.22, -0.04, k));
      this.kitePack.rotation.x = THREE.MathUtils.lerp(0.14, -Math.PI * 0.44, k);
      const wingScale = THREE.MathUtils.lerp(0.38, 1.15, k);
      this.kiteWingL.scale.set(wingScale, wingScale, wingScale);
      this.kiteWingR.scale.set(wingScale, wingScale, wingScale);
      this.kiteWingL.rotation.y = THREE.MathUtils.lerp(0.65, 0.08, k);
      this.kiteWingR.rotation.y = THREE.MathUtils.lerp(-0.65, -0.08, k);
    }

    // Update world matrices & live Verlet vermilion scarf!
    this.root.updateMatrixWorld(true);
    this.getScarfWorldAnchor(this.tmpWorldAnchor);
    this.scarf.update(this.tmpWorldAnchor, this.velocity, time, step, this.mode === 'glide');
  }
}
