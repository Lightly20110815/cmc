import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { BLOCK } from '../src/core/blocks/blocks.js';
import { CH_BLOCK, CH_SKY } from '../src/core/light/lightEngine.js';

function makeWorld(radius = 2) {
  const w = new World({ seed: 1 });
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

const bl = (w, x, y, z) => w.light.getLight(CH_BLOCK, x, y, z);
const sky = (w, x, y, z) => w.light.getLight(CH_SKY, x, y, z);

/** place a torch with a supporting block underneath (else it pops off) */
function placeTorch(w, x, y, z) {
  w.setBlock(x, y - 1, z, BLOCK.STONE);
  w.setBlock(x, y, z, BLOCK.TORCH, 0);
}

describe('block light', () => {
  it('torch emits 14 and decays by 1 per block (BFS metric)', () => {
    const w = makeWorld();
    placeTorch(w, 0, 40, 0);
    expect(bl(w, 0, 40, 0)).toBe(14);
    expect(bl(w, 1, 40, 0)).toBe(13);
    expect(bl(w, 5, 40, 0)).toBe(9);
    expect(bl(w, 7, 40, 7)).toBe(0);   // manhattan 14 -> 0
    expect(bl(w, 13, 40, 0)).toBe(1);
    expect(bl(w, 14, 40, 0)).toBe(0);  // fully decayed at 14 blocks
    expect(bl(w, 0, 45, 0)).toBe(9);   // vertical spread too
  });

  it('multiple sources superpose with max(), capped at 15', () => {
    const w = makeWorld();
    placeTorch(w, -2, 40, 0);
    placeTorch(w, 2, 40, 0);
    expect(bl(w, 0, 40, 0)).toBe(12); // 2 away from both
    expect(bl(w, -2, 40, 0)).toBe(14);
    w.setBlock(3, 40, 0, BLOCK.GLOWSTONE); // 15 emitter next to torch
    expect(bl(w, 3, 40, 0)).toBe(15);
    expect(bl(w, 2, 40, 0)).toBe(14); // torch cell: max(own 14, 15-1)=14
    expect(bl(w, 4, 40, 0)).toBe(14);
  });

  it('removing a source leaves no residual light', () => {
    const w = makeWorld();
    placeTorch(w, 0, 40, 0);
    w.setBlock(0, 40, 0, BLOCK.AIR, 0);
    for (let x = -15; x <= 15; x++) {
      for (let y = 30; y <= 55; y++) {
        expect(bl(w, x, y, 0)).toBe(0);
      }
    }
  });

  it('removing one of two sources converges to the single-source field', () => {
    const w = makeWorld();
    placeTorch(w, -3, 40, 2);
    placeTorch(w, 4, 40, -1);
    w.setBlock(4, 40, -1, BLOCK.AIR, 0);

    const ref = makeWorld();
    placeTorch(ref, -3, 40, 2);
    ref.setBlock(4, 39, -1, BLOCK.STONE); // same supporting stone as w
    for (let x = -16; x <= 16; x++) {
      for (let z = -16; z <= 16; z++) {
        for (let y = 34; y <= 46; y++) {
          expect(bl(w, x, y, z)).toBe(bl(ref, x, y, z));
        }
      }
    }
  });

  it('opaque blocks cast shadows (light routes around)', () => {
    const w = makeWorld();
    placeTorch(w, 0, 40, 0);
    // wall at x=1 covering a 3x3 area in y/z
    for (let y = 39; y <= 41; y++) {
      for (let z = -1; z <= 1; z++) w.setBlock(1, y, z, BLOCK.STONE);
    }
    expect(bl(w, 1, 40, 0)).toBe(0);  // inside the wall
    // (2,40,0): shortest open path is around the wall edge -> longer than 2
    expect(bl(w, 2, 40, 0)).toBeLessThan(12);
    expect(bl(w, 2, 40, 0)).toBeGreaterThan(0);
  });

  it('glass passes light without attenuation beyond distance', () => {
    const w = makeWorld();
    placeTorch(w, 0, 40, 0);
    w.setBlock(1, 40, 0, BLOCK.GLASS);
    expect(bl(w, 2, 40, 0)).toBe(12); // 14 - 2 steps, glass transparent
  });

  it('redstone lamp meta flip adds/removes light level 15', () => {
    const w = makeWorld();
    w.setBlock(0, 40, 0, BLOCK.REDSTONE_LAMP, 0);
    expect(bl(w, 1, 40, 0)).toBe(0);
    w.setMeta(0, 40, 0, 1); // lit
    expect(bl(w, 0, 40, 0)).toBe(15);
    expect(bl(w, 1, 40, 0)).toBe(14);
    w.setMeta(0, 40, 0, 0); // off
    expect(bl(w, 1, 40, 0)).toBe(0);
  });
});

describe('skylight', () => {
  it('open sky is 15 everywhere above ground', () => {
    const w = makeWorld(0);
    expect(sky(w, 5, 5, 5)).toBe(15);
    expect(sky(w, 8, 70, 8)).toBe(15);
  });

  it('a roof casts a soft shadow; removing it restores the beam', () => {
    const w = makeWorld(1);
    for (let x = -1; x <= 1; x++) {
      for (let z = -1; z <= 1; z++) w.setBlock(x, 40, z, BLOCK.STONE);
    }
    expect(sky(w, 0, 39, 0)).toBe(13); // center: two lateral hops from open sky
    expect(sky(w, 1, 39, 0)).toBe(14); // edge: one hop
    expect(sky(w, 0, 41, 0)).toBe(15); // above the roof unaffected
    w.setBlock(0, 40, 0, BLOCK.AIR);
    expect(sky(w, 0, 39, 0)).toBe(15); // beam restored through the hole
    expect(sky(w, 0, 10, 0)).toBe(15); // all the way down
  });

  it('an enclosed room is pitch black until a hole is opened', () => {
    const w = makeWorld(1);
    // 5x5x4 shell around (0, 40, 0)
    for (let x = -2; x <= 2; x++) {
      for (let z = -2; z <= 2; z++) {
        for (let y = 38; y <= 42; y++) {
          const shell = Math.abs(x) === 2 || Math.abs(z) === 2 || y === 38 || y === 42;
          if (shell) w.setBlock(x, y, z, BLOCK.STONE);
        }
      }
    }
    expect(sky(w, 0, 40, 0)).toBe(0);
    expect(bl(w, 0, 40, 0)).toBe(0);
    w.setBlock(2, 40, 0, BLOCK.AIR); // open a window
    expect(sky(w, 0, 40, 0)).toBeGreaterThan(0);
  });

  it('water breaks the sun beam and attenuates skylight gradually', () => {
    const w = makeWorld(0);
    // stone shaft blocks side light; water column inside, open at the top
    for (let y = 0; y <= 41; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx !== 0 || dz !== 0) w.setBlock(8 + dx, y, 8 + dz, BLOCK.STONE);
        }
      }
    }
    for (let y = 30; y <= 40; y++) w.setBlock(8, y, 8, BLOCK.WATER, 0);
    expect(sky(w, 8, 42, 8)).toBe(15); // above water: full beam
    expect(sky(w, 8, 40, 8)).toBe(14); // entering water costs 1
    expect(sky(w, 8, 36, 8)).toBe(10); // -1 per block of depth
    expect(sky(w, 8, 8, 8)).toBeLessThan(4); // deep below is dim
  });
});
