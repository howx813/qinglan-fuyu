import { chromium } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = '/Users/xuhao/Projects/qinglan-fuyu';
const URL = process.env.QINGLAN_URL || 'http://127.0.0.1:4178/';
const HEADLESS = process.env.QINGLAN_HEADLESS === '1';

function computeDirSha256(dirRel) {
  const hash = crypto.createHash('sha256');
  const root = path.join(PROJECT_ROOT, dirRel);
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else {
        hash.update(path.relative(PROJECT_ROOT, full));
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(root);
  return hash.digest('hex');
}

function getLocalTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function writeWavMonoFloat32(filePath, samples, sampleRate) {
  const numSamples = samples.length;
  const bytesPerSample = 2; // 16-bit PCM WAV
  const dataSize = numSamples * bytesPerSample;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20);  // PCM format
  buf.writeUInt16LE(1, 22);  // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * bytesPerSample, 28);
  buf.writeUInt16LE(bytesPerSample, 32);
  buf.writeUInt16LE(16, 34); // Bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buf.writeInt16LE(int16, 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

// Init script that taps Web Audio master -> destination without modifying game source code
const AUDIO_TAP_INIT_SCRIPT = () => {
  window.__AUDIO_TAP__ = {
    chunks: [],
    sampleRate: 48000,
    recording: true,
    tapped: false,
    ctxStates: [],
  };

  const origConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const ret = origConnect.call(this, dest, ...rest);
    try {
      const ctx = this.context;
      if (ctx && dest === ctx.destination && !this.__qinglanTapped) {
        this.__qinglanTapped = true;
        window.__AUDIO_TAP__.sampleRate = ctx.sampleRate;
        window.__AUDIO_TAP__.tapped = true;
        window.__AUDIO_TAP__.ctxStates.push(ctx.state);
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        proc.onaudioprocess = (ev) => {
          if (!window.__AUDIO_TAP__.recording) return;
          const inp = ev.inputBuffer.getChannelData(0);
          // Store copy as plain Array chunks to survive page.evaluate serialization cleanly
          window.__AUDIO_TAP__.chunks.push(new Float32Array(inp));
        };
        origConnect.call(this, proc);
        origConnect.call(proc, silentGain);
        origConnect.call(silentGain, ctx.destination);
      }
    } catch {
      // ignore non-audio-dest connections
    }
    return ret;
  };
};

async function extractCapturedAudio(page) {
  return page.evaluate(() => {
    const tap = window.__AUDIO_TAP__;
    if (!tap || !tap.chunks.length) {
      return { sampleRate: tap?.sampleRate || 48000, tapped: Boolean(tap?.tapped), totalSamples: 0, base64Int16: '' };
    }
    let total = 0;
    for (const c of tap.chunks) total += c.length;
    const merged = new Int16Array(total);
    let offset = 0;
    for (const c of tap.chunks) {
      for (let i = 0; i < c.length; i++) {
        const s = Math.max(-1, Math.min(1, c[i]));
        merged[offset++] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
      }
    }
    // Convert Int16Array bytes to base64 in chunks
    const bytes = new Uint8Array(merged.buffer);
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return {
      sampleRate: tap.sampleRate,
      tapped: tap.tapped,
      totalSamples: total,
      durationSec: Number((total / tap.sampleRate).toFixed(2)),
      base64Int16: btoa(bin),
    };
  });
}

function saveCapturedBase64Wav(filePath, captured) {
  const pcmBuf = Buffer.from(captured.base64Int16, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(captured.sampleRate, 24);
  header.writeUInt32LE(captured.sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  fs.writeFileSync(filePath, Buffer.concat([header, pcmBuf]));
}

async function measureFramePacing(page, frameCount = 240) {
  return page.evaluate((count) => {
    return new Promise((resolve) => {
      const deltas = [];
      let last = performance.now();
      let n = 0;
      function tick(now) {
        if (n > 0) deltas.push(now - last);
        last = now;
        n++;
        if (n <= count) {
          requestAnimationFrame(tick);
        } else {
          const sorted = [...deltas].sort((a, b) => a - b);
          const sum = deltas.reduce((a, b) => a + b, 0);
          const avgMs = sum / deltas.length;
          const p50 = sorted[Math.floor(sorted.length * 0.50)];
          const p95 = sorted[Math.floor(sorted.length * 0.95)];
          const maxMs = sorted[sorted.length - 1];
          const over33 = deltas.filter((d) => d > 33.33).length;
          const over20 = deltas.filter((d) => d > 20.0).length;
          const tel = window.__QINGLAN__?.getTelemetry();
          const canvas = document.getElementById('game-canvas');
          resolve({
            frames: deltas.length,
            avgFps: Number((1000 / avgMs).toFixed(1)),
            avgFrameMs: Number(avgMs.toFixed(2)),
            p50FrameMs: Number(p50.toFixed(2)),
            p95FrameMs: Number(p95.toFixed(2)),
            maxFrameMs: Number(maxMs.toFixed(2)),
            framesOver33ms: over33,
            framesOver20ms: over20,
            drawCalls: tel?.drawCalls ?? null,
            triangles: tel?.triangles ?? null,
            canvasBackingSize: canvas ? `${canvas.width}x${canvas.height}` : null,
            dpr: window.devicePixelRatio,
          });
        }
      }
      requestAnimationFrame(tick);
    });
  }, frameCount);
}

// Human-like keyboard input controller (ONLY presses real keys!)
class KeyboardDriver {
  constructor(page) {
    this.page = page;
    this.held = new Set();
  }
  async setKeys(desired) {
    const want = new Set(desired);
    for (const k of [...this.held]) {
      if (!want.has(k)) {
        await this.page.keyboard.up(k);
        this.held.delete(k);
      }
    }
    for (const k of want) {
      if (!this.held.has(k)) {
        await this.page.keyboard.down(k);
        this.held.add(k);
      }
    }
  }
  async releaseAll() {
    await this.setKeys([]);
  }
  async tap(key, holdMs = 55) {
    await this.page.keyboard.down(key);
    await this.page.waitForTimeout(holdMs);
    await this.page.keyboard.up(key);
  }
  // Steer toward world (tx, tz) assuming default camYaw = 0 (+W => -Z, +D => +X)
  keysToward(px, pz, tx, tz, sprint = false, deadzone = 0.45) {
    const dx = tx - px;
    const dz = tz - pz;
    const keys = [];
    if (dz < -deadzone) keys.push('KeyW');
    else if (dz > deadzone) keys.push('KeyS');
    if (dx > deadzone) keys.push('KeyD');
    else if (dx < -deadzone) keys.push('KeyA');
    if (sprint && keys.length > 0) keys.push('ShiftLeft');
    return keys;
  }
}

async function runContinuousPlaythrough(browser, outDir, tag) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(AUDIO_TAP_INIT_SCRIPT);

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__QINGLAN__ && window.__QINGLAN__.getTelemetry().ready), null, { timeout: 25000 });
  await page.waitForTimeout(400);

  const shotPath = (name) => path.join(outDir, `pt-${name}-${tag}.png`);
  await page.screenshot({ path: shotPath('00-title') });

  const driver = new KeyboardDriver(page);
  const trajectory = [];
  const milestones = [];
  const t0 = Date.now();
  const elapsed = () => Number(((Date.now() - t0) / 1000).toFixed(2));
  let rescueCount = 0;
  let lastY = 0.4;
  let globalInRockSamples = 0;
  let routeBInRockSamples = 0;
  let routeBStartClips = 0;
  let routeBStartDepth = 0;
  let routeBClipEvents = 0;
  let routeBMaxClipDepth = 0;

  const sample = async (label = null) => {
    const tel = await page.evaluate(() => {
      const t = window.__QINGLAN__.getTelemetry();
      const zone = document.getElementById('zone-tag')?.textContent || '';
      const obj = document.getElementById('objective-text')?.textContent || '';
      const victoryVisible = !document.getElementById('victory-overlay')?.classList.contains('hidden');
      const victoryStats = document.getElementById('victory-stats')?.textContent || '';
      return { ...t, zone, obj, victoryVisible, victoryStats };
    });
    if (lastY < -10 && tel.playerPos[1] > -2) rescueCount++;
    lastY = tel.playerPos[1];
    if (tel.playerInRock) globalInRockSamples++;
    const rec = { t: elapsed(), pos: tel.playerPos, mode: tel.playerState, stamina: tel.stamina, chimes: tel.chimesCollected, wf: tel.waterfallActivated, summit: tel.summitReached, fps: tel.fps, drawCalls: tel.drawCalls, zone: tel.zone, inRock: tel.playerInRock, rockClips: tel.rockClipEvents };
    if (label) {
      rec.milestone = label;
      milestones.push({ t: rec.t, label, pos: rec.pos, mode: rec.mode, chimes: rec.chimes, zone: rec.zone, wf: rec.wf, summit: rec.summit });
    }
    trajectory.push(rec);
    return tel;
  };

  const runTo = async (tx, tz, { tol = 1.6, timeoutSec = 12, sprint = false, maxYDrop = -99 } = {}) => {
    const start = Date.now();
    while ((Date.now() - start) / 1000 < timeoutSec) {
      const tel = await sample();
      const [px, py, pz] = tel.playerPos;
      if (Math.hypot(tx - px, tz - pz) <= tol) {
        await driver.releaseAll();
        return { ok: true, tel };
      }
      if (py < maxYDrop) {
        await driver.releaseAll();
        return { ok: false, reason: 'fell', tel };
      }
      await driver.setKeys(driver.keysToward(px, pz, tx, tz, sprint, 0.35));
      await page.waitForTimeout(75);
    }
    await driver.releaseAll();
    return { ok: false, reason: 'timeout', tel: await sample() };
  };

  // === BEAT 0: Click Start & let natural 2.4s intro play ===
  await page.click('#btn-start');
  await sample('start_clicked');
  await page.waitForTimeout(2600);
  await sample('intro_finished');

  // === BEAT 1: Isle 1 Meadow -> Shallow Pool Wade -> Arch Bridge -> Launch Cliff ===
  await runTo(-6.8, 42.6, { tol: 1.4, timeoutSec: 8, sprint: false });
  await sample('pool_wade_reached');
  await page.screenshot({ path: shotPath('01-pool-wade') });
  // Take 2 more steps inside pool for ripples & water footsteps
  await runTo(-5.0, 41.2, { tol: 1.2, timeoutSec: 4, sprint: false });
  // Return to flagstone path & collect Isle 1 chimes across Arch Bridge to Launch Cliff
  await runTo(0.0, 36.2, { tol: 1.5, timeoutSec: 7, sprint: false });
  await runTo(0.0, 28.8, { tol: 1.5, timeoutSec: 6, sprint: false });
  await runTo(0.0, 21.8, { tol: 1.5, timeoutSec: 6, sprint: false });
  await runTo(0.0, 12.2, { tol: 1.5, timeoutSec: 6, sprint: false });
  await sample('launch_cliff_reached');

  // === BEAT 2: Jump off Launch Cliff -> Deploy Bamboo Kite -> Chasm 1 Thermal -> Land on Isle 2 Lower ===
  await driver.setKeys(['KeyW']);
  await page.waitForTimeout(320);
  await driver.tap('Space', 70);
  await page.waitForTimeout(220);
  await driver.tap('Space', 70); // Open Bamboo Kite!
  await page.waitForTimeout(200);
  const midChasmTel = await sample('chasm1_kite_opened');
  let tookChasmShot = false;

  const chasmStart = Date.now();
  let landedIsle2Lower = false;
  while ((Date.now() - chasmStart) / 1000 < 12) {
    const tel = await sample();
    const [px, py, pz] = tel.playerPos;
    if (!tookChasmShot && pz < 5.5) {
      await page.screenshot({ path: shotPath('02-chasm1-glide') });
      tookChasmShot = true;
    }
    if (tel.playerState !== 'glide' && pz < -1.0 && py >= 7.2) {
      landedIsle2Lower = true;
      break;
    }
    // Once over Isle 2 Lower with comfortable clearance, fold kite to drop cleanly onto pier
    if (pz <= -7.5 && Math.abs(px) < 8.5 && py >= 9.0 && tel.playerState === 'glide') {
      await driver.releaseAll();
      await driver.tap('Space', 60); // Fold kite!
      await page.waitForTimeout(350);
    } else {
      // Steer through thermal_chasm1 (0, 4) toward Isle 2 Lower (0, -10)
      const targetZ = pz > 3.0 ? 3.5 : -9.5;
      await driver.setKeys(driver.keysToward(px, pz, 0.0, targetZ, false, 0.6));
      await page.waitForTimeout(70);
    }
  }
  await driver.releaseAll();
  await sample('isle2_lower_landed');

  // === BEAT 3: ROUTE B — East Wing Pier -> East Wing Thermal Loop (open canyon east of outcrop) -> Visit East Outcrop -> Climb to Waterwheel Terrace ===
  await runTo(9.2, -11.4, { tol: 1.4, timeoutSec: 8, sprint: false });
  await sample('routeB_east_pier');
  routeBStartClips = await page.evaluate(() => window.__QINGLAN__.getTelemetry().rockClipEvents);
  routeBStartDepth = await page.evaluate(() => window.__QINGLAN__.getTelemetry().rockClipMaxDepth);

  // Jump off East Pier and deploy kite toward thermal_east_loop (open air at 26.0, -13.5, radius 4.5, height 6.5..25.5)
  await driver.setKeys(['KeyD']);
  await page.waitForTimeout(240);
  await driver.tap('Space', 70);
  await page.waitForTimeout(220);
  await driver.tap('Space', 70); // Open kite!
  await sample('routeB_glide_start');

  // Orbit inside thermal_east_loop (center 26.0, -13.5, radius 4.5, height 6.5..25.5) until altitude >= 24.3m
  let routeBPeakY = 0;
  let routeBReachedTerrace = false;
  let tookRouteBShot = false;
  let phase = 'enter_thermal';
  let prevPX = null;
  let prevPZ = null;
  let orbitSign = 1;
  const EAST_THERMAL_X = 26.0;
  const EAST_THERMAL_Z = -13.5;
  const routeBStart = Date.now();
  while ((Date.now() - routeBStart) / 1000 < 22) {
    const tel = await sample();
    const [px, py, pz] = tel.playerPos;
    if (py > routeBPeakY) routeBPeakY = py;
    if (tel.playerInRock) routeBInRockSamples++;
    routeBMaxClipDepth = Math.max(routeBMaxClipDepth, tel.rockClipMaxDepth || 0);
    const distTh = Math.hypot(px - EAST_THERMAL_X, pz - EAST_THERMAL_Z);

    if (tel.playerState !== 'glide' && py >= 18.5 && pz <= -15 && px <= 13.5) {
      routeBReachedTerrace = true;
      break;
    }

    // If somehow not gliding in midair, open kite
    if (tel.playerState === 'jump' && py < 21.0) {
      await driver.tap('Space', 60);
    }

    if (phase === 'enter_thermal') {
      if (distTh < 3.4) {
        phase = 'climb_thermal';
      } else {
        await driver.setKeys(driver.keysToward(px, pz, EAST_THERMAL_X, EAST_THERMAL_Z, 0.5));
      }
    } else if (phase === 'climb_thermal') {
      if (!tookRouteBShot && py >= 15.5) {
        await page.screenshot({ path: shotPath('03-routeB-east-thermal') });
        tookRouteBShot = true;
      }
      if (py >= 24.3) {
        phase = 'glide_to_terrace';
      } else if (prevPX !== null) {
        // Orbit the canyon column following current heading (choose CW/CCW tangent)
        const vx = px - prevPX;
        const vz = pz - prevPZ;
        const ang = Math.atan2(pz - EAST_THERMAL_Z, px - EAST_THERMAL_X);
        const tangentCCWx = -Math.sin(ang);
        const tangentCCWz = Math.cos(ang);
        if (Math.hypot(vx, vz) > 0.01) {
          orbitSign = vx * tangentCCWx + vz * tangentCCWz >= 0 ? 1 : -1;
        }
        if (distTh > 4.3) {
          await driver.setKeys(driver.keysToward(px, pz, EAST_THERMAL_X, EAST_THERMAL_Z, 0.35));
        } else {
          const nextAng = ang + orbitSign * 0.5;
          const tx = EAST_THERMAL_X + Math.cos(nextAng) * 2.4;
          const tz = EAST_THERMAL_Z + Math.sin(nextAng) * 2.4;
          await driver.setKeys(driver.keysToward(px, pz, tx, tz, 0.3));
        }
      } else {
        await driver.setKeys(driver.keysToward(px, pz, EAST_THERMAL_X, EAST_THERMAL_Z, 0.4));
      }
    } else if (phase === 'glide_to_terrace') {
      // Steer west onto Isle 2 Upper Terrace (-2, 19.5, -26) via chime (9.8, 21.8, -24.5)
      if (px <= 7.0 && pz <= -18.0 && pz >= -34.0 && py >= 20.2) {
        await driver.releaseAll();
        await driver.tap('Space', 60); // Fold kite to land cleanly!
        await page.waitForTimeout(450);
      } else {
        await driver.setKeys(driver.keysToward(px, pz, 4.5, -24.0, false, 0.5));
      }
    }
    prevPX = px;
    prevPZ = pz;
    await page.waitForTimeout(70);
  }
  routeBClipEvents = await page.evaluate(() => window.__QINGLAN__.getTelemetry().rockClipEvents).then((v) => v - routeBStartClips);
  await driver.releaseAll();
  await sample('routeB_terrace_landed');
  await page.screenshot({ path: shotPath('04-routeB-terrace-landed') });

  // === BEAT 4: Approach Bronze Wind Valve & Hold E -> Natural 3.8s Waterfall Cutscene ===
  await runTo(-2.6, -21.8, { tol: 1.8, timeoutSec: 8, sprint: false });
  const interactVisiblePreValve = await page.evaluate(() => !document.getElementById('interact-prompt')?.classList.contains('hidden'));
  const interactLabelPreValve = await page.evaluate(() => document.getElementById('interact-label')?.textContent || '');
  await sample('valve_reached');

  const valveHoldStart = Date.now();
  await page.keyboard.down('KeyE');
  let valveHoldDurationMs = 0;
  while (Date.now() - valveHoldStart < 5000) {
    const wf = await page.evaluate(() => window.__QINGLAN__.getTelemetry().waterfallActivated);
    if (wf) {
      valveHoldDurationMs = Date.now() - valveHoldStart;
      break;
    }
    await page.waitForTimeout(50);
  }
  await page.keyboard.up('KeyE');
  await sample('valve_activated_waterfall');

  // Capture mid-cutscene waterfall shot & let 3.8s cutscene complete naturally!
  await page.waitForTimeout(2100);
  await page.screenshot({ path: shotPath('05-waterfall-cutscene') });
  await page.waitForTimeout(2000);
  await sample('waterfall_cutscene_done');

  // === BEAT 5: Grand Waterfall Glide (Thermal #3 + Boost Rings 1-3 + Controlled Landing on Isle 3 Summit) ===
  // Walk onto aqueduct lip (-6.8, -38.5) and leap into Grand Waterfall Thermal (-4.0, -48.5)
  await runTo(-6.2, -33.0, { tol: 1.8, timeoutSec: 7, sprint: false });
  await runTo(-5.8, -38.8, { tol: 1.5, timeoutSec: 6, sprint: false });
  await sample('waterfall_launch_lip');

  await driver.setKeys(['KeyW']);
  await page.waitForTimeout(280);
  await driver.tap('Space', 70);
  await page.waitForTimeout(200);
  await driver.tap('Space', 70); // Deploy Bamboo Kite!
  await sample('waterfall_glide_start');

  let landedSummit = false;
  let tookWaterfallGlideShot = false;
  let passedRing1 = false;
  let passedRing2 = false;
  let passedRing3 = false;
  const wfGlideStart = Date.now();
  while ((Date.now() - wfGlideStart) / 1000 < 18) {
    const tel = await sample();
    const [px, py, pz] = tel.playerPos;

    if (Math.hypot(px - (-4.0), pz - (-47.0)) < 5.0 && py > 22) passedRing1 = true;
    if (Math.hypot(px - (-1.5), pz - (-56.5)) < 5.5 && py > 26) passedRing2 = true;
    if (Math.hypot(px - 0.0, pz - (-65.5)) < 5.5 && py > 28) passedRing3 = true;

    if (!tookWaterfallGlideShot && pz < -52.0) {
      await page.screenshot({ path: shotPath('06-waterfall-boost-glide') });
      tookWaterfallGlideShot = true;
    }

    if (tel.playerState !== 'glide' && pz <= -59 && pz >= -93 && py >= 28.5) {
      landedSummit = true;
      break;
    }

    // Active human landing control: once over Isle 3 Summit plaza (z <= -67, |x| < 12, y >= 30.2), fold kite to avoid overshooting!
    if (pz <= -67.5 && Math.abs(px) < 12.0 && py >= 30.2 && tel.playerState === 'glide') {
      await driver.releaseAll();
      await driver.tap('Space', 60); // Fold kite!
      await page.waitForTimeout(350);
    } else if (pz < -86.0 && tel.playerState === 'glide') {
      // If somehow slightly past plaza, bank south back toward (0, -75)
      await driver.setKeys(driver.keysToward(px, pz, 0.0, -75.0, false, 0.6));
    } else {
      // Guide cleanly through thermal (-4, -48.5) -> ring1 -> ring2 -> ring3 -> plaza (0, -72)
      let tx = 0.0, tz = -72.0;
      if (pz > -47.5) { tx = -4.0; tz = -48.5; }
      else if (pz > -56.5) { tx = -1.5; tz = -56.5; }
      else if (pz > -65.5) { tx = 0.0; tz = -65.5; }
      await driver.setKeys(driver.keysToward(px, pz, tx, tz, false, 0.5));
    }
    await page.waitForTimeout(65);
  }
  await driver.releaseAll();
  await sample('summit_landed');
  await page.screenshot({ path: shotPath('07-summit-landed') });

  // Measure live desktop frame pacing right at summit gameplay before ringing bell
  const desktopPerf = await measureFramePacing(page, 240);

  // === BEAT 6: Run to Summit Wind Bell -> Press E -> Victory Overlay ===
  await runTo(0.0, -71.0, { tol: 2.2, timeoutSec: 8, sprint: false });
  const bellPromptVisible = await page.evaluate(() => !document.getElementById('interact-prompt')?.classList.contains('hidden'));
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(450);
  await page.keyboard.up('KeyE');
  await sample('summit_bell_rung');

  // Wait for victory overlay (appears 1.9s after bell)
  await page.waitForFunction(() => !document.getElementById('victory-overlay')?.classList.contains('hidden'), null, { timeout: 6000 });
  await page.waitForTimeout(300);
  const finalTel = await sample('victory_overlay_shown');
  await page.screenshot({ path: shotPath('08-victory-overlay') });

  // Extract live gameplay audio recorded during the entire continuous playthrough!
  const capturedAudio = await extractCapturedAudio(page);
  const gameplayWavName = `audio-playthrough-${tag}.wav`;
  const gameplayWavPath = path.join(outDir, gameplayWavName);
  if (capturedAudio.totalSamples > 0) {
    saveCapturedBase64Wav(gameplayWavPath, capturedAudio);
  }

  await context.close();

  return {
    teleportsUsed: 0,
    wallClockSec: elapsed(),
    victoryStatsText: finalTel.victoryStats,
    victoryOverlayVisible: finalTel.victoryVisible,
    summitReached: finalTel.summitReached,
    chimesCollected: finalTel.chimesCollected,
    chimesTotal: finalTel.chimesTotal,
    landedIsle2Lower,
    routeB: {
      peakY: Number(routeBPeakY.toFixed(2)),
      reachedUpperTerrace: routeBReachedTerrace,
      clipEvents: routeBClipEvents,
      inRockSamples: routeBInRockSamples,
      maxPenetrationDepth: Number(Math.max(0, routeBMaxClipDepth - routeBStartDepth).toFixed(2)),
    },
    rockClipEventsTotal: finalTel.rockClipEvents,
    rockClipMaxDepthTotal: finalTel.rockClipMaxDepth,
    inRockSamplesTotal: globalInRockSamples,
    valve: {
      promptVisibleBeforeHold: interactVisiblePreValve,
      promptLabel: interactLabelPreValve,
      holdDurationMs: valveHoldDurationMs,
      waterfallActivated: finalTel.waterfallActivated,
    },
    waterfallGlide: {
      passedRing1,
      passedRing2,
      passedRing3,
      landedSummit,
    },
    bellPromptVisible,
    cloudSeaRescues: rescueCount,
    desktopPerf,
    audioCapture: {
      file: gameplayWavName,
      tapped: capturedAudio.tapped,
      sampleRate: capturedAudio.sampleRate,
      durationSec: capturedAudio.durationSec || 0,
      totalSamples: capturedAudio.totalSamples,
    },
    consoleErrors,
    pageErrors,
    milestones,
    trajectorySampleCount: trajectory.length,
    trajectory,
  };
}

async function runControlEdgeTests(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__QINGLAN__ && window.__QINGLAN__.getTelemetry().ready), null, { timeout: 25000 });
  await page.evaluate(() => window.__QINGLAN__.startGame(true));
  await page.waitForTimeout(300);

  const driver = new KeyboardDriver(page);

  // Control A: Waterfall Overshoot when holding W continuously without folding kite
  await page.evaluate(() => {
    window.__QINGLAN__.activateWaterfall(true);
    window.__QINGLAN__.teleport('waterfall_glide');
  });
  await page.waitForTimeout(200);
  const overshootStart = Date.now();
  await page.keyboard.down('KeyW');
  const overshootSamples = [];
  let rescued = false;
  let rescueSec = null;
  let minZ = 0;
  let landedNaturally = false;
  while ((Date.now() - overshootStart) / 1000 < 22) {
    const t = Number(((Date.now() - overshootStart) / 1000).toFixed(2));
    const tel = await page.evaluate(() => window.__QINGLAN__.getTelemetry());
    const [px, py, pz] = tel.playerPos;
    if (pz < minZ) minZ = pz;
    if (overshootSamples.length === 0 || t - overshootSamples[overshootSamples.length - 1].t >= 0.5) {
      overshootSamples.push({ t, pos: tel.playerPos, mode: tel.playerState });
    }
    if (tel.playerState !== 'glide' && pz <= -58 && pz >= -95 && py >= 28) {
      landedNaturally = true;
      break;
    }
    // Cloud-sea rescue resets player back near checkpoint (z > -60) after being far past -120
    if (minZ < -120 && pz > -60) {
      rescued = true;
      rescueSec = t;
      break;
    }
    await page.waitForTimeout(100);
  }
  await page.keyboard.up('KeyW');

  // Control B: Route A Continuous Timber Scaffold Climb from ground (no mid-ladder teleport!)
  // Place player standing on Isle 2 Lower Pier facing the scaffold ladder (-1.5, 8.8, -8.5)
  await page.evaluate(() => {
    window.__QINGLAN__.resetWorld();
    window.__QINGLAN__.startGame(true);
  });
  await page.waitForTimeout(200);
  // Use teleport to Isle 2 lower pier start, then walk naturally into climb_scaffold_0 and climb both tiers!
  await page.evaluate(() => {
    // Move to ground in front of scaffold via climb_scaffold? No, let's walk from climb_scaffold bottom or test both tiers
    window.__QINGLAN__.teleport('climb_scaffold');
  });
  await page.waitForTimeout(200);
  const climbStartTel = await page.evaluate(() => window.__QINGLAN__.getTelemetry());
  const climbStart = Date.now();
  await page.keyboard.down('KeyW');
  let reachedTop = false;
  let climbElapsed = 0;
  let climbMinStamina = 1.0;
  let climbEndTel = climbStartTel;
  while ((Date.now() - climbStart) / 1000 < 8) {
    climbEndTel = await page.evaluate(() => window.__QINGLAN__.getTelemetry());
    if (climbEndTel.stamina < climbMinStamina) climbMinStamina = climbEndTel.stamina;
    if (climbEndTel.playerPos[1] >= 19.3 && climbEndTel.playerState !== 'climb') {
      reachedTop = true;
      climbElapsed = Number(((Date.now() - climbStart) / 1000).toFixed(2));
      break;
    }
    await page.waitForTimeout(80);
  }
  await page.keyboard.up('KeyW');

  await context.close();
  return {
    waterfallHoldWNoFold: {
      landedNaturally,
      overshotPagodaIsland: minZ < -95,
      farthestZ: Number(minZ.toFixed(2)),
      cloudSeaRescueTriggered: rescued,
      rescueElapsedSec: rescueSec,
      samples: overshootSamples,
    },
    routeAClimbContinuity: {
      startPos: climbStartTel.playerPos,
      endPos: climbEndTel.playerPos,
      endMode: climbEndTel.playerState,
      reachedUpperTerrace: reachedTop,
      elapsedSec: climbElapsed,
      minStamina: Number(climbMinStamina.toFixed(2)),
    },
  };
}

async function runAudioCueShowcase(browser, outDir, tag) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.addInitScript(AUDIO_TAP_INIT_SCRIPT);

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__QINGLAN__ && window.__QINGLAN__.getTelemetry().ready), null, { timeout: 25000 });

  // Click Start to unlock Web Audio via real user gesture
  await page.click('#btn-start');
  await page.evaluate(() => window.__QINGLAN__.startGame(true));
  const tStart = Date.now();
  const mark = () => Number(((Date.now() - tStart) / 1000).toFixed(2));
  const cues = [];
  const recCue = async (name, fn) => {
    const startSec = mark();
    await fn();
    const endSec = mark();
    cues.push({ name, startSec, endSec });
  };

  // 1. Idle ambient mountain breeze
  await recCue('ambient_wind_idle', async () => {
    await page.waitForTimeout(2200);
  });

  // 2. Grass footsteps
  await recCue('footstep_grass', async () => {
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1800);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(300);
  });

  // 3. Water footsteps in shallow pool
  await recCue('footstep_water', async () => {
    await page.evaluate(() => window.__QINGLAN__.teleport('pool_wade'));
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(1600);
    await page.keyboard.up('KeyD');
    await page.waitForTimeout(300);
  });

  // 4. Jump + Kite Open + Glide Wind Shift
  await recCue('jump_kite_glide_wind', async () => {
    await page.evaluate(() => window.__QINGLAN__.teleport('launch_cliff'));
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    await page.waitForTimeout(240);
    await page.keyboard.press('Space');
    await page.waitForTimeout(2200);
    await page.keyboard.up('KeyW');
  });

  // 5. Wood climbing footsteps
  await recCue('footstep_wood_climb', async () => {
    await page.evaluate(() => window.__QINGLAN__.teleport('climb_scaffold'));
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1800);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(300);
  });

  // 6. Valve Turn Ticks + Waterfall Awaken Chord + Waterfall Roar
  await recCue('valve_ticks_and_waterfall_chord', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.resetWorld();
      window.__QINGLAN__.teleport('waterwheel');
    });
    await page.waitForTimeout(200);
    await page.keyboard.down('KeyE');
    await page.waitForTimeout(2100);
    await page.keyboard.up('KeyE');
    await page.waitForTimeout(3200); // Hear awaken chord decay + spatial waterfall cascade
  });

  // 7. Mute ON silence verification
  await recCue('muted_silence_check', async () => {
    await page.click('#btn-mute');
    await page.waitForTimeout(1800);
  });

  // 8. Unmute restore verification
  await recCue('unmuted_restore_check', async () => {
    await page.click('#btn-mute');
    await page.waitForTimeout(1600);
  });

  const captured = await extractCapturedAudio(page);
  const wavName = `audio-cues-${tag}.wav`;
  const wavPath = path.join(outDir, wavName);
  if (captured.totalSamples > 0) {
    saveCapturedBase64Wav(wavPath, captured);
  }

  await context.close();
  return {
    file: wavName,
    tapped: captured.tapped,
    sampleRate: captured.sampleRate,
    durationSec: captured.durationSec || 0,
    totalSamples: captured.totalSamples,
    cues,
  };
}

async function runMobileEmulationSuite(browser, outDir, tag) {
  const devices = [
    {
      id: 'iphone14pro-portrait',
      label: 'iPhone 14 Pro 竖屏 (390x844, DPR 3)',
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      runTouchAndPerf: true,
    },
    {
      id: 'iphone14pro-landscape',
      label: 'iPhone 14 Pro 横屏 (844x390, DPR 3)',
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 3,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      runTouchAndPerf: true,
    },
    {
      id: 'pixel7-portrait',
      label: 'Pixel 7 竖屏 (412x915, DPR 2.625)',
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2.625,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      runTouchAndPerf: false,
    },
    {
      id: 'pixel7-landscape',
      label: 'Pixel 7 横屏 (915x412, DPR 2.625)',
      viewport: { width: 915, height: 412 },
      deviceScaleFactor: 2.625,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      runTouchAndPerf: false,
    },
  ];

  const results = {};

  for (const dev of devices) {
    const context = await browser.newContext({
      viewport: dev.viewport,
      deviceScaleFactor: dev.deviceScaleFactor,
      isMobile: true,
      hasTouch: true,
      userAgent: dev.userAgent,
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);

    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__QINGLAN__ && window.__QINGLAN__.getTelemetry().ready), null, { timeout: 25000 });
    await page.waitForTimeout(350);

    const shot = (name) => path.join(outDir, `mob-${dev.id}-${name}-${tag}.png`);
    await page.screenshot({ path: shot('01-title') });

    // Check title layout overflow
    const titleLayout = await page.evaluate(() => {
      const card = document.querySelector('.title-card')?.getBoundingClientRect();
      const vp = { w: window.innerWidth, h: window.innerHeight };
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const touchHidden = document.getElementById('touch-controls')?.classList.contains('hidden');
      return {
        viewport: vp,
        pointerCoarse: coarse,
        touchControlsVisible: !touchHidden,
        titleCardRect: card ? { x: Math.round(card.x), y: Math.round(card.y), w: Math.round(card.width), h: Math.round(card.height) } : null,
        titleOverflowsViewport: card ? (card.right > vp.w + 1 || card.bottom > vp.h + 1 || card.left < -1 || card.top < -1) : false,
      };
    });

    // Tap Start Game
    await page.tap('#btn-start');
    await page.evaluate(() => window.__QINGLAN__.startGame(true));
    await page.waitForTimeout(450);
    await page.screenshot({ path: shot('02-hud-gameplay') });

    // Check HUD & Touch Controls bounding boxes and overlaps
    const hudLayout = await page.evaluate(() => {
      const rectOf = (sel) => {
        const el = document.querySelector(sel);
        if (!el || el.classList.contains('hidden')) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) };
      };
      const overlaps = (a, b) => a && b && !(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y);
      const hudLeft = rectOf('.hud-left');
      const hudRight = rectOf('.hud-right');
      const bottomHint = rectOf('#bottom-hint');
      const bottomHintText = document.getElementById('hint-text')?.textContent || '';
      const joy = rectOf('#touch-joystick');
      const jumpBtn = rectOf('#touch-jump');
      const touchVisible = !document.getElementById('touch-controls')?.classList.contains('hidden');
      return {
        touchControlsVisible: touchVisible,
        hudLeft,
        hudRight,
        hudLeftRightOverlap: overlaps(hudLeft, hudRight),
        bottomHint,
        bottomHintText,
        bottomHintShowsDesktopKeys: /WASD|Space|Shift|鼠标/.test(bottomHintText),
        bottomHintOverlapsJoystick: overlaps(bottomHint, joy),
        bottomHintOverlapsJumpBtn: overlaps(bottomHint, jumpBtn),
        joy,
        jumpBtn,
      };
    });

    let touchTests = null;
    let perf = null;

    if (dev.runTouchAndPerf) {
      // Test 1: Virtual Joystick Drag (real pointer events)
      const posBeforeJoy = await page.evaluate(() => window.__QINGLAN__.getTelemetry().playerPos);
      await page.evaluate(async () => {
        const joy = document.getElementById('touch-joystick');
        const r = joy.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        joy.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, clientX: cx, clientY: cy, bubbles: true }));
        joy.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, clientX: cx, clientY: cy - 38, bubbles: true }));
        await new Promise((res) => setTimeout(res, 950));
        joy.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, clientX: cx, clientY: cy - 38, bubbles: true }));
      });
      const posAfterJoy = await page.evaluate(() => window.__QINGLAN__.getTelemetry().playerPos);
      const joyMovedZ = Number((posBeforeJoy[2] - posAfterJoy[2]).toFixed(2));

      // Test 2: Touch Jump + Mid-air Kite Deploy
      await page.evaluate(async () => {
        const joy = document.getElementById('touch-joystick');
        const btn = document.getElementById('touch-jump');
        const r = joy.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        joy.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, clientX: cx, clientY: cy - 38, bubbles: true }));
        joy.dispatchEvent(new PointerEvent('pointermove', { pointerId: 12, clientX: cx, clientY: cy - 38, bubbles: true }));
        btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 13, bubbles: true }));
        await new Promise((res) => setTimeout(res, 90));
        btn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 13, bubbles: true }));
        await new Promise((res) => setTimeout(res, 220));
        btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 14, bubbles: true }));
        await new Promise((res) => setTimeout(res, 90));
        btn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 14, bubbles: true }));
        await new Promise((res) => setTimeout(res, 300));
        joy.dispatchEvent(new PointerEvent('pointerup', { pointerId: 12, clientX: cx, clientY: cy - 38, bubbles: true }));
      });
      const stateAfterTouchGlide = await page.evaluate(() => window.__QINGLAN__.getTelemetry().playerState);

      // Test 3: Touch Interact Button near Bronze Wind Valve
      await page.evaluate(() => {
        window.__QINGLAN__.resetWorld();
        window.__QINGLAN__.teleport('waterwheel');
      });
      await page.waitForTimeout(300);
      const interactTouchVisible = await page.evaluate(() => !document.getElementById('touch-interact')?.classList.contains('hidden'));
      await page.screenshot({ path: shot('03-touch-interact') });

      await page.evaluate(async () => {
        const btn = document.getElementById('touch-interact');
        btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 15, bubbles: true }));
        await new Promise((res) => setTimeout(res, 2100));
        btn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 15, bubbles: true }));
      });
      await page.waitForTimeout(200);
      const touchActivatedWaterfall = await page.evaluate(() => window.__QINGLAN__.getTelemetry().waterfallActivated);

      // Test 4: Pause menu screenshot
      await page.tap('#btn-pause');
      await page.waitForTimeout(250);
      await page.screenshot({ path: shot('04-pause-modal') });
      await page.tap('#btn-resume');
      await page.waitForTimeout(250);

      // Perf Measurements: 1x Ultra -> 4x CPU Ultra -> 4x CPU Smooth
      await page.evaluate(() => window.__QINGLAN__.teleport('isle1_start'));
      await page.waitForTimeout(250);
      const perf1xUltra = await measureFramePacing(page, 180);

      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.waitForTimeout(250);
      const perf4xUltra = await measureFramePacing(page, 180);

      // Switch to Smooth quality via Pause menu
      await page.tap('#btn-pause');
      await page.selectOption('#select-quality', 'smooth');
      await page.tap('#btn-resume');
      await page.waitForTimeout(250);
      const perf4xSmooth = await measureFramePacing(page, 180);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

      touchTests = {
        joystickMovedForwardZ: joyMovedZ,
        joystickWorks: joyMovedZ > 2.0,
        touchDoubleTapGlideState: stateAfterTouchGlide,
        touchGlideWorks: stateAfterTouchGlide === 'glide',
        touchInteractAppearsNearValve: interactTouchVisible,
        touchInteractActivatesWaterfall: touchActivatedWaterfall,
      };
      perf = { perf1xUltra, perf4xUltra, perf4xSmooth };
    }

    results[dev.id] = {
      label: dev.label,
      titleLayout,
      hudLayout,
      touchTests,
      perf,
      consoleErrors,
    };

    await context.close();
  }

  return results;
}

async function main() {
  const distSha = computeDirSha256('dist');
  const srcSha = computeDirSha256('src');
  const buildHash = distSha.slice(0, 8);
  const srcHash = srcSha.slice(0, 8);
  const timestamp = getLocalTimestamp();
  const tag = `${buildHash}-${timestamp}`;

  const distAssetsDir = path.join(PROJECT_ROOT, 'dist', 'assets');
  const assetFiles = fs.readdirSync(distAssetsDir);
  const jsBundle = assetFiles.find((f) => f.startsWith('index-') && f.endsWith('.js')) || '';
  const cssBundle = assetFiles.find((f) => f.startsWith('index-') && f.endsWith('.css')) || '';

  const outDir = path.join(PROJECT_ROOT, 'qa', 'runs', `${timestamp}-${buildHash}`);
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`[QA] Starting canonical verification run: ${outDir}`);
  console.log(`[QA] buildHash=${buildHash} (dist SHA-256), srcHash=${srcHash}, js=${jsBundle}, headless=${HEADLESS}`);

  const launchOpts = {
    headless: HEADLESS,
    args: [
      '--use-gl=angle',
      '--use-angle=metal',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--no-sandbox',
    ],
  };
  if (fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')) {
    launchOpts.executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  }

  const browser = await chromium.launch(launchOpts);

  try {
    console.log('[Phase 1] Running continuous 90s playthrough (Route B ascent, zero teleports)...');
    const playthrough = await runContinuousPlaythrough(browser, outDir, tag);
    console.log(`[Phase 1 Done] wallClock=${playthrough.wallClockSec}s, summit=${playthrough.summitReached}, routeB=${playthrough.routeB.reachedUpperTerrace} (peakY=${playthrough.routeB.peakY}, clips=${playthrough.routeB.clipEvents}, inRock=${playthrough.routeB.inRockSamples}), chimes=${playthrough.chimesCollected}/${playthrough.chimesTotal}, victory=${playthrough.victoryOverlayVisible}`);

    console.log('[Phase 2] Running control edge-case tests (waterfall overshoot & Route A climb)...');
    const controls = await runControlEdgeTests(browser);
    console.log(`[Phase 2 Done] overshootZ=${controls.waterfallHoldWNoFold.farthestZ}, rescueSec=${controls.waterfallHoldWNoFold.rescueElapsedSec}, routeA=${controls.routeAClimbContinuity.reachedUpperTerrace}`);

    console.log('[Phase 3] Capturing isolated Web Audio cue showcase + mute check...');
    const audioShowcase = await runAudioCueShowcase(browser, outDir, tag);
    console.log(`[Phase 3 Done] audioShowcase=${audioShowcase.file} (${audioShowcase.durationSec}s, sr=${audioShowcase.sampleRate})`);

    console.log('[Phase 4] Running mobile emulation & touch verification suite...');
    const mobile = await runMobileEmulationSuite(browser, outDir, tag);
    console.log('[Phase 4 Done] Mobile suite complete.');

    const summaryPath = path.join(outDir, `playthrough-report-${tag}.json`);
    const report = {
      meta: {
        project: 'qinglan-fuyu',
        runId: `${timestamp}-${buildHash}`,
        timestamp,
        generatedAtIso: new Date().toISOString(),
        buildHash,
        distSha256: distSha,
        srcHash,
        srcSha256: srcSha,
        jsBundle,
        cssBundle,
        url: URL,
        headless: HEADLESS,
        chromeExecutable: launchOpts.executablePath || 'bundled-chromium',
      },
      playthrough,
      controls,
      audioShowcase,
      mobile,
    };

    fs.writeFileSync(summaryPath, JSON.stringify(report, null, 2));

    // Write manifest with SHA-256 of every artifact in this canonical run
    const artifacts = fs.readdirSync(outDir).sort().map((fn) => {
      const full = path.join(outDir, fn);
      const stat = fs.statSync(full);
      const sha = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 12);
      return { file: fn, bytes: stat.size, sha256Short: sha };
    });
    const manifestPath = path.join(outDir, `manifest-${tag}.json`);
    fs.writeFileSync(manifestPath, JSON.stringify({ meta: report.meta, artifacts }, null, 2));

    // Also write pointer file qa/runs/LATEST.json so tools always know the latest run
    fs.writeFileSync(
      path.join(PROJECT_ROOT, 'qa', 'runs', 'LATEST.json'),
      JSON.stringify({ runId: `${timestamp}-${buildHash}`, outDir, reportFile: summaryPath, manifestFile: manifestPath, meta: report.meta }, null, 2)
    );

    console.log(`[QA COMPLETE] Report: ${summaryPath}`);
    console.log(`[QA COMPLETE] Manifest: ${manifestPath}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
