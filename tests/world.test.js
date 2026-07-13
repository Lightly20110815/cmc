import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { TerrainGenerator } from '../src/core/world/worldgen.js';
import { BLOCK, WATERLOGGED_BIT } from '../src/core/blocks/blocks.js';
import { WORLD_HEIGHT } from '../src/core/constants.js';
import { TickScheduler } from '../src/core/sim/scheduler.js';

/** Empty world (no terrain) with a few chunks loaded — a clean test canvas. */
export function makeFlatWorld(radius = 2) {
  const w = new World({ seed: 1 });
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) {
      w.loadChunk(cx, cz);
    }
  }
  return w;
}

describe('world storage', () => {
  it('get/set block + meta roundtrip', () => {
    const w = makeFlatWorld(1);
    expect(w.getBlockId(3, 10, 3)).toBe(BLOCK.AIR);
    w.setBlock(3, 10, 3, BLOCK.STONE);
    expect(w.getBlockId(3, 10, 3)).toBe(BLOCK.STONE);
    w.setBlock(-5, 12, -9, BLOCK.SLAB, 6);
    expect(w.getBlockId(-5, 12, -9)).toBe(BLOCK.SLAB);
    expect(w.getBlockMeta(-5, 12, -9)).toBe(6);
  });

  it('out-of-range y: bedrock below, air above', () => {
    const w = makeFlatWorld(0);
    expect(w.getBlockId(0, -1, 0)).toBe(BLOCK.BEDROCK);
    expect(w.getBlockId(0, WORLD_HEIGHT, 0)).toBe(BLOCK.AIR);
    expect(w.setBlock(0, -1, 0, BLOCK.STONE)).toBe(false);
  });

  it('edits persist across unload/reload; untouched blocks regenerate', () => {
    const gen = new TerrainGenerator(777);
    const w = new World({ seed: 777, generator: gen });
    w.loadChunk(0, 0);
    const col = gen.columnInfo(8, 8);
    const y = col.height;
    const original = w.getBlockId(8, y, 8);
    w.setBlock(8, y + 3, 8, BLOCK.GLASS);
    w.destroyBlock(8, y, 8);
    expect(w.getBlockId(8, y, 8)).toBe(BLOCK.AIR);
    w.unloadChunk(0, 0);
    expect(w.getBlockId(8, y + 3, 8)).toBe(BLOCK.AIR); // unloaded reads as air
    w.loadChunk(0, 0);
    expect(w.getBlockId(8, y + 3, 8)).toBe(BLOCK.GLASS); // edit restored
    expect(w.getBlockId(8, y, 8)).toBe(BLOCK.AIR);        // removal restored
    expect(w.getBlockId(9, y - 5, 8)).not.toBe(BLOCK.AIR); // terrain regenerated
    expect(original).not.toBe(BLOCK.AIR);
  });

  it('chest inventory persists across unload/reload', () => {
    const w = makeFlatWorld(0);
    w.setBlock(4, 20, 4, BLOCK.CHEST, 0);
    const ent = w.getBlockEntity(4, 20, 4);
    ent.inv.setSlot(0, BLOCK.STONE, 64);
    ent.inv.setSlot(13, BLOCK.GLASS, 10);
    w.unloadChunk(0, 0);
    w.loadChunk(0, 0);
    // chunk regenerated empty, but the edit (chest) + entity store restore it
    expect(w.getBlockId(4, 20, 4)).toBe(BLOCK.CHEST);
    const ent2 = w.getBlockEntity(4, 20, 4);
    expect(ent2.inv.getSlot(0)).toEqual({ id: BLOCK.STONE, count: 64 });
    expect(ent2.inv.getSlot(13)).toEqual({ id: BLOCK.GLASS, count: 10 });
  });

  it('breaking a chest clears its block entity', () => {
    const w = makeFlatWorld(0);
    w.setBlock(4, 20, 4, BLOCK.CHEST, 0);
    w.getBlockEntity(4, 20, 4).inv.setSlot(0, BLOCK.STONE, 1);
    w.destroyBlock(4, 20, 4);
    w.setBlock(4, 20, 4, BLOCK.CHEST, 0);
    expect(w.getBlockEntity(4, 20, 4).inv.isEmpty()).toBe(true);
  });

  it('bedrock cannot be destroyed', () => {
    const w = makeFlatWorld(0);
    w.setBlock(2, 5, 2, BLOCK.BEDROCK);
    expect(w.destroyBlock(2, 5, 2)).toBe(false);
    expect(w.getBlockId(2, 5, 2)).toBe(BLOCK.BEDROCK);
  });

  it('destroying a waterlogged block leaves a water source', () => {
    const w = makeFlatWorld(0);
    w.setBlock(2, 4, 2, BLOCK.STONE);
    w.setBlock(2, 5, 2, BLOCK.FENCE, WATERLOGGED_BIT);
    w.destroyBlock(2, 5, 2);
    expect(w.getBlockId(2, 5, 2)).toBe(BLOCK.WATER);
    expect(w.getBlockMeta(2, 5, 2)).toBe(0); // source
  });

  it('support cascade: wall torch pops when its wall is removed', () => {
    const w = makeFlatWorld(1);
    w.setBlock(5, 20, 5, BLOCK.STONE);
    // torch on the east side of the stone: torch at (6,20,5) attached WEST(4)
    w.setBlock(6, 20, 5, BLOCK.TORCH, 4);
    expect(w.getBlockId(6, 20, 5)).toBe(BLOCK.TORCH);
    w.destroyBlock(5, 20, 5);
    expect(w.getBlockId(6, 20, 5)).toBe(BLOCK.AIR);
  });

  it('support cascade: floor torch pops when floor removed; glass supports torches', () => {
    const w = makeFlatWorld(1);
    w.setBlock(5, 20, 5, BLOCK.GLASS);
    w.setBlock(5, 21, 5, BLOCK.TORCH, 0);
    expect(w.getBlockId(5, 21, 5)).toBe(BLOCK.TORCH);
    w.destroyBlock(5, 20, 5);
    expect(w.getBlockId(5, 21, 5)).toBe(BLOCK.AIR);
  });

  it('door: destroying the bottom half removes the top half', () => {
    const w = makeFlatWorld(1);
    w.setBlock(5, 19, 5, BLOCK.STONE);
    w.setBlock(5, 20, 5, BLOCK.DOOR, 0);      // lower
    w.setBlock(5, 21, 5, BLOCK.DOOR, 1);      // upper
    w.destroyBlock(5, 20, 5);
    expect(w.getBlockId(5, 21, 5)).toBe(BLOCK.AIR);
  });

  it('dirty chunks are tracked and consumed', () => {
    const w = makeFlatWorld(1);
    w.consumeDirty();
    w.setBlock(0, 10, 0, BLOCK.STONE); // chunk border: multiple chunks dirty
    const dirty = w.consumeDirty();
    expect(dirty.has('0,0')).toBe(true);
    expect(dirty.has('-1,0')).toBe(true);
    expect(dirty.has('0,-1')).toBe(true);
    expect(w.consumeDirty()).toBe(null);
  });
});

describe('tick scheduler', () => {
  it('fires in time order, FIFO within the same tick', () => {
    const s = new TickScheduler();
    s.schedule(0, 1, 0, 0, 99, 5, 'a');
    s.schedule(0, 2, 0, 0, 99, 2, 'b');
    s.schedule(0, 3, 0, 0, 99, 5, 'c');
    s.schedule(0, 4, 0, 0, 99, 1, 'd');
    expect(s.popDue(1).map((e) => e.data)).toEqual(['d']);
    expect(s.popDue(4).map((e) => e.data)).toEqual(['b']);
    expect(s.popDue(5).map((e) => e.data)).toEqual(['a', 'c']);
    expect(s.size).toBe(0);
  });

  it('hasPending finds queued entries', () => {
    const s = new TickScheduler();
    s.schedule(0, 1, 2, 3, 7, 4);
    expect(s.hasPending(1, 2, 3, 7)).toBe(true);
    expect(s.hasPending(1, 2, 3, 8)).toBe(false);
  });
});
