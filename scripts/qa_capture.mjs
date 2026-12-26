import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.QINGLAN_URL || 'http://127.0.0.1:4178/';
const OUT_DIR = process.env.QINGLAN_OUT || '/Users/xuhao/projects/qinglan-fuyu/qa';
fs.mkdirSync(OUT_DIR, { recursive: true });

async function main() {
  const launchOpts = {
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=metal',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
    ],
  };
  if (fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')) {
    launchOpts.executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  }

  const browser = await chromium.launch(launchOpts);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const consoleErrors = [];
  const pageErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__QINGLAN__ && window.__QINGLAN__.getTelemetry().ready), null, { timeout: 25000 });
  await page.waitForTimeout(700);

  const report = { url: URL, shots: {}, gameplayTest: {} };

  const capture = async (file, setup) => {
    if (setup) await setup();
    await page.waitForTimeout(600);
    // Read telemetry right before screenshot so HUD and JSON match frame-for-frame
    const tel = await page.evaluate(() => window.__QINGLAN__.getTelemetry());
    const outPath = path.join(OUT_DIR, file);
    await page.screenshot({ path: outPath });
    report.shots[file] = tel;
    console.log(`[Shot] ${file} -> fps=${tel.fps}, drawCalls=${tel.drawCalls}, tris=${tel.triangles}, wf=${tel.waterfallActivated}, errs=${tel.consoleErrors}`);
  };

  // 1. Title Screen Vista (Clean unactivated state)
  await capture('01-title-vista.png');

  // 2. Pure LookDev Hero Frame (Clean world, no UI overlay)
  await capture('02-lookdev-hero.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.resetWorld();
      window.__QINGLAN__.teleport('isle1_start');
      window.__QINGLAN__.setCameraShot('lookdev_hero');
    });
  });

  // 3. A-Yuan Close-up
  await capture('03-ayuan-closeup.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.teleport('isle1_start');
      window.__QINGLAN__.setCameraShot('ayuan_closeup');
    });
  });

  // 4. Shallow Turquoise Pool + Real-Time Ripples
  await capture('04-pool-ripples.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.teleport('pool_wade');
      window.__QINGLAN__.setCameraShot('pool_ripples');
    });
  });

  // 5. Mid-Air Bamboo Kite Gliding across Chasm #1
  await capture('05-glide-chasm.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.teleport('glide_chasm');
      window.__QINGLAN__.setCameraShot('glide_chasm');
    });
  });

  // 6. Timber Scaffolding & Cliff Climbing (Route A)
  await capture('06-climb-scaffold.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.teleport('climb_scaffold');
      window.__QINGLAN__.setCameraShot('climb_scaffold');
    });
  });

  // 7. Waterwheel & Bronze Wind Valve Terrace (TRUE PRE-ACTIVATION STATE!)
  await capture('07-waterwheel-terrace.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.resetWorld();
      window.__QINGLAN__.teleport('waterwheel');
      window.__QINGLAN__.setCameraShot('waterwheel_pre');
    });
  });

  // 8. Activated Roaring Hanging Waterfall + Rainbow Arc + Grand Thermal + Soaring A-Yuan!
  await capture('08-waterfall-rainbow.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.activateWaterfall(true);
      window.__QINGLAN__.teleport('waterfall_glide');
      window.__QINGLAN__.setCameraShot('waterfall_active');
    });
  });

  // 9. Wind-Steward Pagoda Summit Vista
  await capture('09-pagoda-summit.png', async () => {
    await page.evaluate(() => {
      window.__QINGLAN__.teleport('pagoda_summit');
      window.__QINGLAN__.setCameraShot('pagoda_summit');
    });
  });

  // 10. Clean Live Gameplay Verification (Fresh start -> Run -> Jump -> Glide -> Pause/Resume -> Climb -> Valve -> Summit Bell!)
  await page.evaluate(() => localStorage.clear());
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__QINGLAN__ && window.__QINGLAN__.getTelemetry().ready), null, { timeout: 25000 });
  await page.evaluate(() => {
    window.__QINGLAN__.startGame(true);
  });
  await page.waitForTimeout(450);

  const posBeforeRun = await page.evaluate(() => window.__QINGLAN__.getTelemetry().playerPos);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Space');
  await page.waitForTimeout(260);
  await page.keyboard.press('Space');
  await page.waitForTimeout(380);
  const stateMidGlide = await page.evaluate(() => window.__QINGLAN__.getTelemetry());
  await page.keyboard.up('KeyW');

  await capture('10-live-gameplay-hud.png');

  // Verify HUD Pause Button click actually pauses simulation AND Esc resumes!
  await page.click('#btn-pause');
  await page.waitForTimeout(180);
  const pausedByButton = await page.evaluate(() => window.__QINGLAN__.getTelemetry().paused);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(180);
  const resumedByEsc = await page.evaluate(() => window.__QINGLAN__.getTelemetry().paused);

  // Verify Route A Climb upward movement + stamina consumption
  await page.evaluate(() => window.__QINGLAN__.teleport('climb_scaffold'));
  await page.waitForTimeout(200);
  const climbBefore = await page.evaluate(() => window.__QINGLAN__.getTelemetry());
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(700);
  await page.keyboard.up('KeyW');
  const climbAfter = await page.evaluate(() => window.__QINGLAN__.getTelemetry());

  // Verify Live Bronze Wind Valve hold KeyE -> activates waterfall!
  await page.evaluate(() => window.__QINGLAN__.teleport('waterwheel'));
  await page.waitForTimeout(250);
  const preValve = await page.evaluate(() => window.__QINGLAN__.getTelemetry().waterfallActivated);
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(3200);
  await page.keyboard.up('KeyE');
  await page.waitForTimeout(300);
  const postValve = await page.evaluate(() => window.__QINGLAN__.getTelemetry().waterfallActivated);

  // Verify Summit Wind Bell Finale activation!
  await page.evaluate(() => window.__QINGLAN__.teleport('pagoda_bell'));
  await page.waitForTimeout(300);
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyE');
  await page.waitForTimeout(200);
  const summitReached = await page.evaluate(() => window.__QINGLAN__.getTelemetry().summitReached);

  report.gameplayTest = {
    posBeforeRun,
    posAfterRunGlide: stateMidGlide.playerPos,
    playerStateMidGlide: stateMidGlide.playerState,
    movedDistanceZ: Number((posBeforeRun[2] - stateMidGlide.playerPos[2]).toFixed(2)),
    pausedByHudButton: pausedByButton === true,
    resumedByEsc: resumedByEsc === false,
    climbDeltaY: Number((climbAfter.playerPos[1] - climbBefore.playerPos[1]).toFixed(2)),
    climbStaminaUsed: Number((climbBefore.stamina - climbAfter.stamina).toFixed(2)),
    valvePreActivated: preValve,
    valveHoldEActivatedWaterfall: postValve === true,
    summitBellReached: summitReached === true,
    consoleErrors,
    pageErrors,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'capture-report.json'), JSON.stringify(report, null, 2));
  console.log('[Done] gameplayTest =', JSON.stringify(report.gameplayTest));

  const hardPass =
    report.gameplayTest.movedDistanceZ > 3 &&
    report.gameplayTest.playerStateMidGlide === 'glide' &&
    report.gameplayTest.pausedByHudButton &&
    report.gameplayTest.resumedByEsc &&
    report.gameplayTest.climbDeltaY > 0.8 &&
    report.gameplayTest.valveHoldEActivatedWaterfall &&
    report.gameplayTest.summitBellReached &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0;

  await browser.close();
  if (!hardPass) {
    console.error('[FAIL] One or more hard gameplay assertions failed!');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
