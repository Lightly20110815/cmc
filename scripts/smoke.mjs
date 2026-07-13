#!/usr/bin/env node
/**
 * Headless smoke test: boots the game in a real Chrome, verifies that the
 * world loads without console errors, the simulation ticks, chunks stream,
 * the /demo circuits behave, and measures raw render cost at 1920x1080.
 *
 * Prereqs: `npm run dev` running on :5173 (or pass PORT=...), plus a local
 * Chrome/Chromium. Uses chrome-remote-interface-free CDP via puppeteer-core
 * if available, else falls back to instructions.
 *
 * Usage: PORT=5173 node scripts/smoke.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const PORT = process.env.PORT || '5173';
const URL = `http://localhost:${PORT}/?seed=12345&autostart=1`;

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium'
];

async function main() {
  let puppeteer;
  try {
    puppeteer = (await import('puppeteer-core')).default;
  } catch {
    console.error('puppeteer-core not installed. Run: npm i -D puppeteer-core');
    process.exit(2);
  }
  const chrome = CHROME_PATHS.find((p) => existsSync(p));
  if (!chrome) {
    console.error('No local Chrome found. Set CHROME env var to a browser binary.');
    process.exit(2);
  }

  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME || chrome,
    headless: 'new',
    args: ['--use-angle=default', '--window-size=1920,1080']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });

  const errors = [];
  page.on('pageerror', (e) => {
    if (/Pointer Lock/i.test(e.message)) return; // headless has no gestures
    errors.push('pageerror: ' + e.message);
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/404|favicon/.test(m.text())) return; // cosmetic resource misses
    errors.push('console.error: ' + m.text());
  });

  console.log('opening', URL);
  await page.goto(URL, { waitUntil: 'load', timeout: 30000 });

  // wait for the world to finish its initial load
  await page.waitForFunction(
    () => window.CMC && document.getElementById('overlay').style.display === 'none',
    { timeout: 60000 }
  );
  console.log('world loaded');
  await new Promise((r) => setTimeout(r, 3000)); // let streaming finish

  const report = await page.evaluate(async () => {
    const out = {};
    const { executeCommand } = await import('/src/core/commands/commands.js');
    const { useBlock } = await import('/src/core/interact/placement.js');
    const B = (await import('/src/core/blocks/blocks.js'));

    out.seed = CMC.world.seed;
    out.chunksLoaded = CMC.world.chunks.size;
    out.meshes = CMC.chunks.meshes.size;

    // simulation ticks forward
    const t0 = CMC.world.gameTime;
    await new Promise((r) => setTimeout(r, 600));
    out.ticksAdvanced = CMC.world.gameTime - t0;

    // /time command works instantly
    executeCommand(CMC.world, '/time set midnight', { player: CMC.player });
    out.timeSet = CMC.world.timeOfDay === 18000;
    executeCommand(CMC.world, '/time set noon', { player: CMC.player });

    // build the redstone demo and probe the NOT gate + decay line
    const res = executeCommand(CMC.world, '/demo', { player: CMC.player });
    const m = res.message.match(/(-?\d+) (-?\d+) (-?\d+)/);
    const [ox, oy, oz] = [+m[1], +m[2], +m[3]];
    await new Promise((r) => setTimeout(r, 800)); // let it settle (ticks run)
    out.notGateLampOn = B.lampLit(CMC.world.getBlockMeta(ox + 4, oy, oz));
    useBlock(CMC.world, ox, oy, oz); // lever ON
    await new Promise((r) => setTimeout(r, 700));
    out.notGateLampOffAfterLever = !B.lampLit(CMC.world.getBlockMeta(ox + 4, oy, oz));
    out.decayFirst = B.dustPower(CMC.world.getBlockMeta(ox + 1, oy, oz + 24));
    out.decay15th = B.dustPower(CMC.world.getBlockMeta(ox + 15, oy, oz + 24));
    out.refreshed = B.dustPower(CMC.world.getBlockMeta(ox + 17, oy, oz + 24));

    // raw render throughput at 1080p
    const r = CMC.renderer, s = CMC.scene, c = CMC.player.camera;
    r.setSize(1920, 1080, false);
    c.aspect = 1920 / 1080;
    c.updateProjectionMatrix();
    for (let i = 0; i < 10; i++) r.render(s, c);
    const gl = r.getContext();
    const rt0 = performance.now();
    for (let i = 0; i < 100; i++) {
      c.rotation.y += 0.002;
      r.render(s, c);
    }
    gl.finish();
    out.renderMsPerFrame = +((performance.now() - rt0) / 100).toFixed(2);
    out.drawCalls = r.info.render.calls;
    out.triangles = r.info.render.triangles;
    out.heapMB = performance.memory
      ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
    return out;
  });

  console.log(JSON.stringify(report, null, 2));
  await browser.close();

  const failures = [];
  if (errors.length) failures.push(`console errors: ${errors.join(' | ')}`);
  if (report.chunksLoaded < 200) failures.push('too few chunks loaded');
  if (report.meshes < 200) failures.push('too few meshes');
  if (report.ticksAdvanced < 5) failures.push('simulation not ticking');
  if (!report.timeSet) failures.push('/time set failed');
  if (!report.notGateLampOn) failures.push('NOT gate lamp should start lit');
  if (!report.notGateLampOffAfterLever) failures.push('NOT gate did not invert');
  if (report.decayFirst !== 15) failures.push('decay line head != 15');
  if (report.decay15th !== 1) failures.push('decay line 15th dust != 1');
  if (report.refreshed !== 15) failures.push('repeater did not refresh');
  if (report.renderMsPerFrame > 16.6) failures.push('render cost > 16.6ms/frame @1080p');
  if (report.heapMB && report.heapMB > 512) failures.push('heap > 512MB');

  if (failures.length) {
    console.error('SMOKE FAILED:\n - ' + failures.join('\n - '));
    process.exit(1);
  }
  console.log('SMOKE PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
