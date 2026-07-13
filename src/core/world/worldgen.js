/**
 * Procedural terrain generation.
 *
 * Fully deterministic: every block is a pure function of (seed, x, y, z).
 * Chunk generation writes ONLY into the chunk being generated; features that
 * can cross chunk borders (trees) are handled by scanning a margin of
 * neighboring columns and emitting just the blocks that fall inside this
 * chunk. This guarantees chunk-load-order independence.
 *
 * Biomes: OCEAN, PLAINS, HILLS, DESERT (+ beaches at coastlines).
 * The height field is a continuous function of continentalness/roughness
 * noises, so biome borders never produce cliffs.
 *
 * Structures: desert wells (vanilla-style) and buried beach chests. Their
 * footprint is kept inside a single chunk so they are trivially deterministic.
 */
import { CHUNK_SIZE, WORLD_HEIGHT, SEA_LEVEL } from '../constants.js';
import { BLOCK } from '../blocks/blocks.js';
import { blockIndex } from './chunk.js';
import { fbm2, valueNoise2, smoothstep, spline } from '../math/noise.js';
import { hash2, hash3, hashFloat2, hashFloat3, makeRng, mix32 } from '../math/rng.js';
import { Inventory } from '../inventory/inventory.js';

export const BIOME = { OCEAN: 0, PLAINS: 1, HILLS: 2, DESERT: 3 };
export const BIOME_NAMES = ['Ocean', 'Plains', 'Hills', 'Desert'];

const HEIGHT_SPLINE = [
  [-1.0, 14],
  [-0.45, 17],
  [-0.12, 26],
  [0.0, 30],
  [0.4, 33],
  [1.0, 36]
];

const TREE_MARGIN = 3; // max horizontal reach of a tree canopy

export class TerrainGenerator {
  constructor(seed) {
    this.seed = seed | 0;
    // decorrelated sub-seeds for each noise field
    this.sCont = mix32(seed ^ 0x1a2b3c4d);
    this.sRough = mix32(seed ^ 0x2b3c4d5e);
    this.sTemp = mix32(seed ^ 0x3c4d5e6f);
    this.sDetail = mix32(seed ^ 0x4d5e6f70);
    this.sHill = mix32(seed ^ 0x5e6f7081);
    this.sGrove = mix32(seed ^ 0x6f708192);
    this.sTree = mix32(seed ^ 0x708192a3);
    this.sFlora = mix32(seed ^ 0x8192a3b4);
    this.sFloor = mix32(seed ^ 0x92a3b4c5);
    this.sWell = mix32(seed ^ 0xa3b4c5d6);
    this.sChest = mix32(seed ^ 0xb4c5d6e7);
    this.sOre = mix32(seed ^ 0xc5d6e7f8);
  }

  /** Height/biome info for a column. Pure function of (seed, x, z). */
  columnInfo(x, z) {
    const cont = fbm2(this.sCont, x * 0.0016, z * 0.0016, 4);
    const rough = fbm2(this.sRough, x * 0.003, z * 0.003, 3);
    const temp = fbm2(this.sTemp, x * 0.0026, z * 0.0026, 3);
    const detail = fbm2(this.sDetail, x * 0.02, z * 0.02, 3);
    const hillN = fbm2(this.sHill, x * 0.009, z * 0.009, 4);

    const base = spline(HEIGHT_SPLINE, cont);
    const land = smoothstep(-0.04, 0.12, cont);
    const hillMask = smoothstep(0.02, 0.42, rough) * land;
    const hillH = hillMask * Math.pow(Math.max(0, hillN * 0.5 + 0.5), 1.4) * 34;

    // thresholds calibrated against the actual fbm2 value distribution
    const desert = temp > 0.30 && cont > 0.02;
    const duneH = desert ? (valueNoise2(this.sHill, x * 0.03, z * 0.03) * 0.5 + 0.5) * 3 : 0;

    let h = base + detail * 2.2 * (0.35 + 0.65 * land) + hillH + duneH;
    const height = Math.max(4, Math.min(WORLD_HEIGHT - 14, Math.floor(h)));

    let biome;
    if (cont < -0.12) biome = BIOME.OCEAN;
    else if (desert) biome = BIOME.DESERT;
    else if (hillMask > 0.55) biome = BIOME.HILLS;
    else biome = BIOME.PLAINS;

    const beach = biome !== BIOME.OCEAN && biome !== BIOME.DESERT &&
      height <= SEA_LEVEL + 1 && cont < 0.08;
    return { height, biome, beach };
  }

  biomeAt(x, z) {
    return this.columnInfo(x, z).biome;
  }

  /** Fill a chunk with terrain + features. Writes only into `chunk`. */
  generate(chunk) {
    const baseX = chunk.cx * CHUNK_SIZE;
    const baseZ = chunk.cz * CHUNK_SIZE;
    const blocks = chunk.blocks;
    const meta = chunk.meta;

    // --- column info cache over chunk + margin -------------------------
    const M = TREE_MARGIN;
    const W = CHUNK_SIZE + M * 2;
    const cache = new Array(W * W);
    const info = (lx, lz) => {
      const i = (lz + M) * W + (lx + M);
      let c = cache[i];
      if (!c) c = cache[i] = this.columnInfo(baseX + lx, baseZ + lz);
      return c;
    };

    // --- base terrain ---------------------------------------------------
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx, wz = baseZ + lz;
        const col = info(lx, lz);
        const h = col.height;
        const sandy = col.biome === BIOME.DESERT || col.beach;
        let oceanTop = BLOCK.DIRT;
        if (col.biome === BIOME.OCEAN) {
          const p = valueNoise2(this.sFloor, wx * 0.06, wz * 0.06);
          oceanTop = p > 0.25 ? BLOCK.SAND : p < -0.3 ? BLOCK.GRAVEL : BLOCK.DIRT;
        }
        const bedrockTop = hash2(this.seed, wx, wz) & 1; // jagged 1-2 deep

        for (let y = 0; y <= h; y++) {
          const idx = blockIndex(lx, y, lz);
          let id;
          if (y <= bedrockTop) id = BLOCK.BEDROCK;
          else if (sandy && y > h - 4) id = BLOCK.SAND;
          else if (sandy && y > h - 8) id = BLOCK.SANDSTONE;
          else if (col.biome === BIOME.OCEAN && y > h - 3) id = oceanTop;
          else if (!sandy && col.biome !== BIOME.OCEAN && y === h) id = BLOCK.GRASS;
          else if (!sandy && col.biome !== BIOME.OCEAN && y > h - 4) id = BLOCK.DIRT;
          else id = BLOCK.STONE;
          blocks[idx] = id;
        }
        // water fill up to sea level
        for (let y = h + 1; y <= SEA_LEVEL; y++) {
          blocks[blockIndex(lx, y, lz)] = BLOCK.WATER;
        }
      }
    }

    // --- ore veins (contained in chunk, deterministic per chunk) --------
    const oreRng = makeRng(hash2(this.sOre, chunk.cx, chunk.cz));
    const vein = (count, size, yMin, yMax, id) => {
      for (let i = 0; i < count; i++) {
        let x = oreRng.nextInt(CHUNK_SIZE);
        let y = oreRng.range(yMin, yMax);
        let z = oreRng.nextInt(CHUNK_SIZE);
        const n = oreRng.range(size[0], size[1]);
        for (let s = 0; s < n; s++) {
          if (x >= 0 && x < CHUNK_SIZE && y > 0 && y < WORLD_HEIGHT && z >= 0 && z < CHUNK_SIZE) {
            const idx = blockIndex(x, y, z);
            if (blocks[idx] === BLOCK.STONE) blocks[idx] = id;
          }
          x += oreRng.range(-1, 1);
          y += oreRng.range(-1, 1);
          z += oreRng.range(-1, 1);
        }
      }
    };
    vein(12, [6, 9], 6, 52, BLOCK.COAL_ORE);
    vein(8, [4, 7], 6, 44, BLOCK.IRON_ORE);
    vein(3, [3, 5], 4, 26, BLOCK.GOLD_ORE);
    vein(2, [3, 6], 4, 14, BLOCK.DIAMOND_ORE);

    // --- trees (margin scan: trees from neighbor columns reach into us) --
    for (let lz = -M; lz < CHUNK_SIZE + M; lz++) {
      for (let lx = -M; lx < CHUNK_SIZE + M; lx++) {
        const col = info(lx, lz);
        if ((col.biome !== BIOME.PLAINS && col.biome !== BIOME.HILLS) || col.beach) continue;
        if (col.height <= SEA_LEVEL) continue;
        const wx = baseX + lx, wz = baseZ + lz;
        const grove = fbm2(this.sGrove, wx * 0.012, wz * 0.012, 2);
        const dens = grove > 0.55 ? 1 / 24 : grove > 0.2 ? 1 / 90 : 1 / 600;
        if (hashFloat2(this.sTree, wx, wz) >= dens) continue;
        this._tree(chunk, lx, lz, col.height, wx, wz);
      }
    }

    // --- small flora (single blocks: no margin needed) -------------------
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const col = info(lx, lz);
        const wx = baseX + lx, wz = baseZ + lz;
        const y = col.height + 1;
        if (y >= WORLD_HEIGHT) continue;
        const idx = blockIndex(lx, y, lz);
        if (blocks[idx] !== BLOCK.AIR) continue;
        const ground = blocks[blockIndex(lx, col.height, lz)];
        const r = hashFloat2(this.sFlora, wx, wz);
        if (ground === BLOCK.GRASS) {
          if (r < 1 / 16) blocks[idx] = BLOCK.TALL_GRASS;
          else if (r < 1 / 16 + 1 / 90) blocks[idx] = BLOCK.POPPY;
          else if (r < 1 / 16 + 2 / 90) blocks[idx] = BLOCK.DANDELION;
        } else if (ground === BLOCK.SAND && col.biome === BIOME.DESERT) {
          if (r < 1 / 130) {
            // cactus: needs all 4 neighbor columns strictly lower
            const clear =
              info(lx - 1, lz).height < col.height && info(lx + 1, lz).height < col.height &&
              info(lx, lz - 1).height < col.height && info(lx, lz + 1).height < col.height;
            if (clear) {
              const ch = 1 + (hash3(this.sFlora, wx, wz, 7) & 1) + (hash3(this.sFlora, wx, wz, 11) & 1);
              for (let i = 0; i < ch && y + i < WORLD_HEIGHT; i++) {
                blocks[blockIndex(lx, y + i, lz)] = BLOCK.CACTUS;
              }
            }
          } else if (r < 1 / 130 + 1 / 60) {
            blocks[idx] = BLOCK.DEAD_BUSH;
          }
        }
        // sugar cane on shores (sand or grass right at sea level next to water)
        if ((ground === BLOCK.SAND || ground === BLOCK.GRASS) && col.height === SEA_LEVEL &&
          blocks[idx] === BLOCK.AIR && r > 0.5 && r < 0.5 + 1 / 14) {
          const nearWater =
            info(lx - 1, lz).height < SEA_LEVEL || info(lx + 1, lz).height < SEA_LEVEL ||
            info(lx, lz - 1).height < SEA_LEVEL || info(lx, lz + 1).height < SEA_LEVEL;
          if (nearWater) {
            const ch = 2 + (hash3(this.sFlora, wx, wz, 13) & 1);
            for (let i = 0; i < ch && y + i < WORLD_HEIGHT; i++) {
              blocks[blockIndex(lx, y + i, lz)] = BLOCK.SUGAR_CANE;
            }
          }
        }
      }
    }

    // --- structures (footprint kept inside this chunk) -------------------
    this._desertWell(chunk, info);
    this._buriedChest(chunk, info);

    chunk.computeHeights();
  }

  /** Standard oak: trunk 4-6, two wide canopy layers + two narrow ones. */
  _tree(chunk, lx, lz, groundY, wx, wz) {
    const trunkH = 4 + (hash3(this.sTree, wx, wz, 1) % 3 + 3) % 3; // 4..6
    const topY = groundY + trunkH; // y of highest log
    const put = (x, y, z, id, onlyAir) => {
      if (x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE || y < 1 || y >= WORLD_HEIGHT) return;
      const idx = blockIndex(x, y, z);
      if (onlyAir && chunk.blocks[idx] !== BLOCK.AIR) return;
      chunk.blocks[idx] = id;
      chunk.meta[idx] = 0;
    };
    // canopy: radius-2 layers below the top, radius-1 at top, plus-shape above
    for (let dy = -2; dy <= 1; dy++) {
      const y = topY + dy;
      const r = dy < 0 ? 2 : 1;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx === 0 && dz === 0 && dy <= 0) continue; // trunk column
          const corner = Math.abs(dx) === r && Math.abs(dz) === r;
          if (dy === 1 && corner) continue; // top layer is a plus shape
          if (corner && r === 2 && (hash3(this.sTree, wx + dx, wz + dz, y) & 1)) continue;
          put(lx + dx, y, lz + dz, BLOCK.LEAVES, true);
        }
      }
    }
    for (let i = 1; i <= trunkH; i++) {
      put(lx, groundY + i, lz, BLOCK.LOG, false);
    }
  }

  /** Vanilla-style desert well: 3x3 sandstone rim + center water, slab ring. */
  _desertWell(chunk, info) {
    if (hashFloat2(this.sWell, chunk.cx, chunk.cz) >= 1 / 60) return;
    const ox = 4 + (hash3(this.sWell, chunk.cx, chunk.cz, 1) >>> 8) % 8;
    const oz = 4 + (hash3(this.sWell, chunk.cx, chunk.cz, 2) >>> 8) % 8;
    const center = info(ox, oz);
    if (center.biome !== BIOME.DESERT) return;
    // flat enough?
    for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) {
      const c = info(ox + dx, oz + dz);
      if (c.biome !== BIOME.DESERT || Math.abs(c.height - center.height) > 1) return;
    }
    const H = center.height;
    const blocks = chunk.blocks, meta = chunk.meta;
    const set = (x, y, z, id, m = 0) => {
      const idx = blockIndex(x, y, z);
      blocks[idx] = id;
      meta[idx] = m;
    };
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = ox + dx, z = oz + dz;
        // clear space above
        for (let y = H + 1; y <= H + 4 && y < WORLD_HEIGHT; y++) set(x, y, z, BLOCK.AIR);
        set(x, H, z, BLOCK.SANDSTONE);
        const ring = Math.max(Math.abs(dx), Math.abs(dz));
        if (ring === 2) {
          set(x, H + 1, z, BLOCK.SLAB, 2); // sandstone slab lip
        } else if (ring === 1) {
          set(x, H + 1, z, BLOCK.SANDSTONE);
        } else {
          set(x, H + 1, z, BLOCK.WATER, 0); // the well water (source)
        }
      }
    }
  }

  /** Buried treasure: a chest with loot 3 blocks under a beach. */
  _buriedChest(chunk, info) {
    if (hashFloat2(this.sChest, chunk.cx, chunk.cz) >= 1 / 80) return;
    const ox = 2 + (hash3(this.sChest, chunk.cx, chunk.cz, 1) >>> 8) % 12;
    const oz = 2 + (hash3(this.sChest, chunk.cx, chunk.cz, 2) >>> 8) % 12;
    const col = info(ox, oz);
    if (!col.beach) return;
    const y = col.height - 3;
    if (y < 2) return;
    const idx = blockIndex(ox, y, oz);
    chunk.blocks[idx] = BLOCK.CHEST;
    chunk.meta[idx] = hash3(this.sChest, ox, oz, 3) & 3;
    const inv = new Inventory(27);
    const rng = makeRng(hash3(this.sChest, chunk.cx, chunk.cz, 4));
    const loot = [BLOCK.GOLD_ORE, BLOCK.DIAMOND_ORE, BLOCK.IRON_ORE, BLOCK.OBSIDIAN, BLOCK.GLOWSTONE];
    const n = rng.range(3, 8);
    for (let i = 0; i < n; i++) {
      inv.setSlot(rng.nextInt(27), loot[rng.nextInt(loot.length)], rng.range(1, 24));
    }
    chunk.blockEntities.set(idx, { type: 'chest', inv });
  }

  /** Deterministic spawn: first non-ocean column spiraling out from origin. */
  findSpawn() {
    for (let r = 0; r < 40; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = dx * 8, z = dz * 8;
          const col = this.columnInfo(x, z);
          if (col.biome !== BIOME.OCEAN && col.height > SEA_LEVEL) {
            return { x: x + 0.5, y: col.height + 1, z: z + 0.5 };
          }
        }
      }
    }
    return { x: 0.5, y: WORLD_HEIGHT - 10, z: 0.5 };
  }
}
