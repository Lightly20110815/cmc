import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { installSystems } from '../src/core/systems.js';
import { executeCommand } from '../src/core/commands/commands.js';
import { skyIntensity, sunAngle, TIME_PRESETS } from '../src/core/world/time.js';
import { BLOCK, lampLit, pistonExtended, dustPower, rsTorchLit } from '../src/core/blocks/blocks.js';
import { useBlock } from '../src/core/interact/placement.js';
import { buildRedstoneDemo } from '../src/core/demo/demo.js';

function makeWorld(radius = 3) {
  const w = new World({ seed: 1 });
  installSystems(w);
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

const tick = (w, n = 1) => { for (let i = 0; i < n; i++) w.tick(); };

describe('time system', () => {
  it('/time set with presets and numbers takes effect immediately', () => {
    const w = makeWorld(0);
    expect(executeCommand(w, '/time set day').ok).toBe(true);
    expect(w.timeOfDay).toBe(1000);
    executeCommand(w, '/time set noon');
    expect(w.timeOfDay).toBe(6000);
    executeCommand(w, '/time set night');
    expect(w.timeOfDay).toBe(13000);
    executeCommand(w, '/time set midnight');
    expect(w.timeOfDay).toBe(18000);
    executeCommand(w, '/time set 4321');
    expect(w.timeOfDay).toBe(4321);
    expect(executeCommand(w, '/time set nonsense').ok).toBe(false);
    executeCommand(w, '/time add 100');
    expect(w.timeOfDay).toBe(4421);
  });

  it('time advances with ticks and wraps at 24000', () => {
    const w = makeWorld(0);
    w.timeOfDay = 23999;
    tick(w, 2);
    expect(w.timeOfDay).toBe(1);
  });

  it('sky intensity: bright at noon, dim at midnight, smooth dusk', () => {
    expect(skyIntensity(TIME_PRESETS.noon)).toBe(1);
    expect(skyIntensity(TIME_PRESETS.midnight)).toBeLessThan(0.3);
    const dusk1 = skyIntensity(12300);
    const dusk2 = skyIntensity(13000);
    expect(dusk1).toBeGreaterThan(dusk2);
    expect(dusk2).toBeGreaterThan(skyIntensity(14000));
    expect(sunAngle(6000)).toBeCloseTo(0); // overhead at noon
  });

  it('/seed and /tp work', () => {
    const w = makeWorld(0);
    expect(executeCommand(w, '/seed').message).toContain(String(w.seed));
    let tp = null;
    const player = { pos: { x: 0, y: 30, z: 0 }, teleport: (x, y, z) => { tp = [x, y, z]; } };
    expect(executeCommand(w, '/tp 10 40 -5', { player }).ok).toBe(true);
    expect(tp).toEqual([10, 40, -5]);
    expect(executeCommand(w, '/tp abc', { player }).ok).toBe(false);
    expect(executeCommand(w, '/bogus').ok).toBe(false);
  });
});

describe('/demo redstone showcase', () => {
  it('builds working circuits: NOT gate, clock, latch, door, decay line', () => {
    const w = makeWorld(4);
    const o = buildRedstoneDemo(w, 0, 0);
    const at = (x, y, z) => [o.x + x, o.y + y, o.z + z];
    tick(w, 10);

    // NOT gate: lever off -> torch on -> lamp lit
    expect(lampLit(w.getBlockMeta(...at(4, 0, 0)))).toBe(true);
    useBlock(w, ...at(0, 0, 0)); // lever ON
    tick(w, 8); // torch 2gt + lamp off-delay 4gt
    expect(lampLit(w.getBlockMeta(...at(4, 0, 0)))).toBe(false);

    // clock: the lamp on top of block A must flash over time
    const states = new Set();
    for (let t = 0; t < 50; t++) {
      tick(w, 1);
      states.add(lampLit(w.getBlockMeta(...at(0, 1, 4))));
    }
    expect(states.size).toBe(2);

    // RS latch: exactly one torch lit; SET button flips it
    const ta = () => rsTorchLit(w.getBlockMeta(...at(1, 0, 10)));
    const tb = () => rsTorchLit(w.getBlockMeta(...at(3, 0, 12)));
    expect(ta()).not.toBe(tb());
    if (ta()) {
      useBlock(w, ...at(-1, 0, 10)); // SET: powers A -> TA off
      tick(w, 40);
      expect(ta()).toBe(false);
      expect(tb()).toBe(true);
    }

    // piston door: closed by default (torches on -> pistons extended)
    tick(w, 10);
    expect(pistonExtended(w.getBlockMeta(...at(10, 0, 15)))).toBe(true);
    expect(w.getBlockId(...at(12, 0, 15))).toBe(BLOCK.PLANKS);
    expect(w.getBlockId(...at(13, 1, 15))).toBe(BLOCK.PLANKS);
    useBlock(w, ...at(12, 0, 20)); // master lever -> open
    tick(w, 12);
    expect(pistonExtended(w.getBlockMeta(...at(10, 0, 15)))).toBe(false);
    expect(w.getBlockId(...at(12, 0, 15))).toBe(BLOCK.AIR);
    expect(w.getBlockId(...at(13, 1, 15))).toBe(BLOCK.AIR);

    // comparator line: empty chest -> no signal
    expect(dustPower(w.getBlockMeta(...at(2, 0, 22)))).toBe(0);
    const inv = w.getBlockEntity(...at(0, 0, 22)).inv;
    for (let i = 0; i < 27; i++) inv.setSlot(i, BLOCK.STONE, 64);
    tick(w, 4);
    expect(dustPower(w.getBlockMeta(...at(2, 0, 22)))).toBe(15);

    // decay + refresh line
    expect(dustPower(w.getBlockMeta(...at(15, 0, 24)))).toBe(1);
    expect(dustPower(w.getBlockMeta(...at(17, 0, 24)))).toBe(15);
    expect(lampLit(w.getBlockMeta(...at(26, 0, 24)))).toBe(true);
  }, 120000);
});
