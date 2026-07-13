import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { installSystems } from '../src/core/systems.js';
import { BLOCK, waterLevel, waterFalling, isWaterlogged, WATERLOGGED_BIT } from '../src/core/blocks/blocks.js';

function makeWorld(radius = 1) {
  const w = new World({ seed: 1 });
  installSystems(w);
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

function floorAt(w, y, r = 10) {
  for (let x = -r; x <= r; x++) {
    for (let z = -r; z <= r; z++) w.setBlock(x, y, z, BLOCK.STONE, 0, 13);
  }
}

const tick = (w, n = 1) => { for (let i = 0; i < n; i++) w.tick(); };
const Y = 21;

describe('water flow', () => {
  it('a source on the floor spreads sideways with increasing levels', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.WATER, 0);
    tick(w, 60);
    expect(waterLevel(w.getBlockMeta(1, Y, 0))).toBe(1);
    expect(waterLevel(w.getBlockMeta(4, Y, 0))).toBe(4);
    expect(w.getBlockId(8, Y, 0)).toBe(BLOCK.AIR); // range is 7
  });

  it('water falls into holes and spreads from the bottom', () => {
    const w = makeWorld();
    floorAt(w, 20);
    floorAt(w, 15, 3); // lower basin
    // shaft below the source
    w.setBlock(2, 20, 0, BLOCK.AIR);
    for (let y = 16; y < 20; y++) w.setBlock(2, y, 0, BLOCK.AIR);
    w.setBlock(0, Y, 0, BLOCK.WATER, 0);
    tick(w, 120);
    expect(w.getBlockId(2, 19, 0)).toBe(BLOCK.WATER);
    expect(waterFalling(w.getBlockMeta(2, 19, 0))).toBe(true);
    expect(w.getBlockId(3, 16, 0)).toBe(BLOCK.WATER); // spread in the basin
  });

  it('removing the source drains the flow', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.WATER, 0);
    tick(w, 60);
    expect(w.getBlockId(3, Y, 0)).toBe(BLOCK.WATER);
    w.setBlock(0, Y, 0, BLOCK.AIR);
    tick(w, 200);
    for (let x = -7; x <= 7; x++) {
      expect(w.getBlockId(x, Y, 0)).toBe(BLOCK.AIR);
    }
  });

  it('two sources over solid ground create a new source between them', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.WATER, 0);
    w.setBlock(2, Y, 0, BLOCK.WATER, 0);
    tick(w, 40);
    expect(waterLevel(w.getBlockMeta(1, Y, 0))).toBe(0); // became a source
    // classic infinite pool: removing one source leaves the others intact
    w.setBlock(0, Y, 0, BLOCK.AIR);
    tick(w, 40);
    expect(waterLevel(w.getBlockMeta(1, Y, 0))).toBe(0);
  });

  it('flowing water pops torches instantly and washes away dust', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(2, Y, 0, BLOCK.TORCH, 0);
    w.setBlock(3, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 0, BLOCK.WATER, 0);
    tick(w, 60);
    expect(w.getBlockId(2, Y, 0)).toBe(BLOCK.WATER); // torch dropped
    expect(w.getBlockId(3, Y, 0)).toBe(BLOCK.WATER); // dust washed away
  });

  it('waterlogged fence stays put; breaking it leaves the water source', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.FENCE, WATERLOGGED_BIT);
    tick(w, 40);
    expect(w.getBlockId(0, Y, 0)).toBe(BLOCK.FENCE);
    expect(isWaterlogged(w.getBlockMeta(0, Y, 0))).toBe(true);
    w.destroyBlock(0, Y, 0);
    expect(w.getBlockId(0, Y, 0)).toBe(BLOCK.WATER);
    expect(waterLevel(w.getBlockMeta(0, Y, 0))).toBe(0);
  });

  it('waterfall pools settle: no perpetual oscillation ticks', () => {
    const w = makeWorld();
    floorAt(w, 20);
    floorAt(w, 24, 3); // upper shelf
    w.setBlock(0, 25, 0, BLOCK.WATER, 0); // source spills off the shelf edge
    tick(w, 400); // plenty of time to reach equilibrium
    const before = w.scheduler.size;
    tick(w, 100);
    // equilibrium: the scheduler must go quiet (no self-sustaining ticks)
    expect(w.scheduler.size).toBe(0);
    expect(before).toBe(0);
  });

  it('sources do not flow uphill or displace solid blocks', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(1, Y, 0, BLOCK.STONE);
    w.setBlock(0, Y, 0, BLOCK.WATER, 0);
    tick(w, 40);
    expect(w.getBlockId(1, Y, 0)).toBe(BLOCK.STONE);
    expect(w.getBlockId(1, Y + 1, 0)).toBe(BLOCK.AIR);
  });
});
