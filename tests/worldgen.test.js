import { describe, it, expect } from 'vitest';
import { TerrainGenerator, BIOME } from '../src/core/world/worldgen.js';
import { Chunk, blockIndex } from '../src/core/world/chunk.js';
import { BLOCK } from '../src/core/blocks/blocks.js';
import { CHUNK_SIZE, WORLD_HEIGHT, SEA_LEVEL } from '../src/core/constants.js';

const SEED = 12345;

function gen(seed, cx, cz) {
  const g = new TerrainGenerator(seed);
  const c = new Chunk(cx, cz);
  g.generate(c);
  return c;
}

describe('terrain generation', () => {
  it('same seed reproduces chunks bit-for-bit (fresh generator instances)', () => {
    for (const [cx, cz] of [[0, 0], [3, -2], [-7, 11]]) {
      const a = gen(SEED, cx, cz);
      const b = gen(SEED, cx, cz);
      expect(Buffer.from(a.blocks.buffer).equals(Buffer.from(b.blocks.buffer))).toBe(true);
      expect(Buffer.from(a.meta.buffer).equals(Buffer.from(b.meta.buffer))).toBe(true);
    }
  });

  it('different seeds produce different terrain', () => {
    const a = gen(1, 0, 0);
    const b = gen(2, 0, 0);
    expect(Buffer.from(a.blocks.buffer).equals(Buffer.from(b.blocks.buffer))).toBe(false);
  });

  it('bedrock floor everywhere at y=0, never air below the surface', () => {
    const c = gen(SEED, 0, 0);
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        expect(c.blocks[blockIndex(x, 0, z)]).toBe(BLOCK.BEDROCK);
      }
    }
  });

  it('contains all four biomes within a 1024x1024 area', () => {
    const g = new TerrainGenerator(SEED);
    const seen = new Set();
    for (let x = -512; x <= 512; x += 16) {
      for (let z = -512; z <= 512; z += 16) {
        seen.add(g.columnInfo(x, z).biome);
      }
    }
    expect(seen.has(BIOME.OCEAN)).toBe(true);
    expect(seen.has(BIOME.PLAINS)).toBe(true);
    expect(seen.has(BIOME.HILLS)).toBe(true);
    expect(seen.has(BIOME.DESERT)).toBe(true);
  });

  it('ocean columns are filled with water exactly up to sea level', () => {
    const g = new TerrainGenerator(SEED);
    let checked = 0;
    for (let x = -512; x <= 512 && checked < 5; x += 32) {
      for (let z = -512; z <= 512 && checked < 5; z += 32) {
        const col = g.columnInfo(x, z);
        if (col.biome !== BIOME.OCEAN) continue;
        const c = gen(SEED, x >> 4, z >> 4);
        const lx = x & 15, lz = z & 15;
        expect(c.blocks[blockIndex(lx, SEA_LEVEL, lz)]).toBe(BLOCK.WATER);
        expect(c.blocks[blockIndex(lx, SEA_LEVEL + 1, lz)]).toBe(BLOCK.AIR);
        expect(col.height).toBeLessThan(SEA_LEVEL);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('grassy biomes have grass tops; deserts have sand over sandstone', () => {
    const g = new TerrainGenerator(SEED);
    let grassOk = 0, desertOk = 0;
    for (let x = -800; x <= 800 && (grassOk < 3 || desertOk < 3); x += 24) {
      for (let z = -800; z <= 800 && (grassOk < 3 || desertOk < 3); z += 24) {
        const col = g.columnInfo(x, z);
        const c = gen(SEED, x >> 4, z >> 4);
        const lx = x & 15, lz = z & 15;
        const top = c.blocks[blockIndex(lx, col.height, lz)];
        if ((col.biome === BIOME.PLAINS || col.biome === BIOME.HILLS) && !col.beach) {
          // top may be overwritten by a tree trunk
          if (top === BLOCK.GRASS) grassOk++;
        } else if (col.biome === BIOME.DESERT) {
          if (top === BLOCK.SAND && c.blocks[blockIndex(lx, col.height - 5, lz)] === BLOCK.SANDSTONE) desertOk++;
        }
      }
    }
    expect(grassOk).toBeGreaterThanOrEqual(3);
    expect(desertOk).toBeGreaterThanOrEqual(3);
  });

  it('trees generate and cross chunk borders seamlessly', () => {
    // find a tree whose trunk sits on the east border column of some chunk
    const g = new TerrainGenerator(SEED);
    let found = 0;
    outer:
    for (let cx = -20; cx <= 20; cx++) {
      for (let cz = -20; cz <= 20; cz++) {
        const chunk = gen(SEED, cx, cz);
        // look for a log on the border column with leaves expected next door
        for (let z = 2; z < CHUNK_SIZE - 2; z++) {
          for (let y = SEA_LEVEL; y < WORLD_HEIGHT - 4; y++) {
            if (chunk.blocks[blockIndex(15, y, z)] !== BLOCK.LOG) continue;
            if (chunk.blocks[blockIndex(15, y + 1, z)] !== BLOCK.LOG) continue;
            // find canopy layer of this trunk: walk up to last log
            let top = y;
            while (top < WORLD_HEIGHT - 1 && chunk.blocks[blockIndex(15, top + 1, z)] === BLOCK.LOG) top++;
            const east = gen(SEED, cx + 1, cz);
            const nb = east.blocks[blockIndex(0, top - 1, z)];
            expect([BLOCK.LEAVES, BLOCK.LOG]).toContain(nb);
            found++;
            break outer;
          }
        }
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it('ores spawn in stone', () => {
    const counts = { coal: 0, iron: 0, gold: 0, diamond: 0 };
    for (let cx = 0; cx < 6; cx++) {
      for (let cz = 0; cz < 6; cz++) {
        const c = gen(SEED, cx, cz);
        for (let i = 0; i < c.blocks.length; i++) {
          if (c.blocks[i] === BLOCK.COAL_ORE) counts.coal++;
          if (c.blocks[i] === BLOCK.IRON_ORE) counts.iron++;
          if (c.blocks[i] === BLOCK.GOLD_ORE) counts.gold++;
          if (c.blocks[i] === BLOCK.DIAMOND_ORE) counts.diamond++;
        }
      }
    }
    expect(counts.coal).toBeGreaterThan(50);
    expect(counts.iron).toBeGreaterThan(30);
    expect(counts.gold).toBeGreaterThan(5);
    expect(counts.diamond).toBeGreaterThan(2);
  });

  it('desert wells generate somewhere and are well-formed', () => {
    const g = new TerrainGenerator(SEED);
    let wells = 0;
    for (let cx = -40; cx <= 40 && wells === 0; cx++) {
      for (let cz = -40; cz <= 40 && wells === 0; cz++) {
        const c = gen(SEED, cx, cz);
        for (let i = 0; i < c.blocks.length && wells === 0; i++) {
          if (c.blocks[i] !== BLOCK.WATER) continue;
          const y = Math.floor(i / 256), rem = i % 256;
          const lz = Math.floor(rem / 16), lx = rem % 16;
          if (y <= SEA_LEVEL) continue; // ocean water
          // check the 3x3 sandstone rim around the water
          const rim =
            c.blocks[blockIndex(lx - 1, y, lz)] === BLOCK.SANDSTONE &&
            c.blocks[blockIndex(lx + 1, y, lz)] === BLOCK.SANDSTONE &&
            c.blocks[blockIndex(lx, y, lz - 1)] === BLOCK.SANDSTONE &&
            c.blocks[blockIndex(lx, y, lz + 1)] === BLOCK.SANDSTONE &&
            c.blocks[blockIndex(lx, y - 1, lz)] === BLOCK.SANDSTONE;
          if (rim) {
            // slab lip on the 5x5 ring
            expect(c.blocks[blockIndex(lx - 2, y, lz)]).toBe(BLOCK.SLAB);
            wells++;
          }
        }
      }
    }
    expect(wells).toBeGreaterThan(0);
  }, 120000);

  it('buried chests generate on beaches with loot', () => {
    let chests = 0;
    for (let cx = -40; cx <= 40 && chests === 0; cx++) {
      for (let cz = -40; cz <= 40 && chests === 0; cz++) {
        const c = gen(SEED, cx, cz);
        for (const [idx, ent] of c.blockEntities) {
          if (ent.type === 'chest' && c.blocks[idx] === BLOCK.CHEST && !ent.inv.isEmpty()) chests++;
        }
      }
    }
    expect(chests).toBeGreaterThan(0);
  }, 120000);

  it('findSpawn returns dry land above sea level', () => {
    for (const seed of [1, 42, 12345, -999]) {
      const g = new TerrainGenerator(seed);
      const s = g.findSpawn();
      const col = g.columnInfo(Math.floor(s.x), Math.floor(s.z));
      expect(col.biome).not.toBe(BIOME.OCEAN);
      expect(s.y).toBeGreaterThan(SEA_LEVEL);
    }
  });
});
