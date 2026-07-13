/**
 * Voxel lighting engine: two channels (block light, skylight), 0..15.
 *
 * Algorithms (implemented from first principles):
 *  - Addition: BFS flood fill. Spreading into a neighbor costs
 *    max(1, opacity(neighbor)). Skylight at level 15 travels straight down
 *    through opacity-0 cells without loss (the "sun beam" rule).
 *  - Removal: classic two-phase BFS. Phase 1 zeroes every cell whose light
 *    strictly depended on the removed source (level < parent level, plus the
 *    downward-15 skylight case); cells with independent equal/higher light
 *    become re-fill sources. Phase 2 re-propagates from those sources and
 *    from any light emitters that were zeroed. This removes sources cleanly
 *    with no residual bright spots.
 *
 * Multiple sources superpose via max(), capped at 15 by construction.
 */
import { CHUNK_SIZE, WORLD_HEIGHT, DIRS, DIR_DOWN } from '../constants.js';
import { OPACITY, emissionOf, WATERLOGGED_BIT } from '../blocks/blocks.js';
import { blockIndex } from '../world/chunk.js';

export const CH_BLOCK = 0;
export const CH_SKY = 1;

const OPAQUE_SENTINEL = 255; // unloaded chunk: acts as an impenetrable border

export class LightEngine {
  constructor(world) {
    this.world = world;
  }

  /** Effective light opacity at a world position (waterlogged adds 1). */
  opacityAt(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return OPAQUE_SENTINEL;
    const chunk = this.world.chunkAt(x, z);
    if (!chunk) return OPAQUE_SENTINEL;
    const idx = blockIndex(x & 15, y, z & 15);
    const op = OPACITY[chunk.blocks[idx]];
    if (op === 0 && (chunk.meta[idx] & WATERLOGGED_BIT) !== 0) return 1;
    return op;
  }

  getLight(ch, x, y, z) {
    if (y < 0) return 0; // below bedrock: darkness (must NOT read as sky!)
    if (y >= WORLD_HEIGHT) return ch === CH_SKY ? 15 : 0; // open sky above
    const chunk = this.world.chunkAt(x, z);
    if (!chunk) return 0;
    const arr = ch === CH_SKY ? chunk.skyLight : chunk.blockLight;
    return arr[blockIndex(x & 15, y, z & 15)];
  }

  setLight(ch, x, y, z, v) {
    const chunk = this.world.chunkAt(x, z);
    if (!chunk || y < 0 || y >= WORLD_HEIGHT) return;
    const arr = ch === CH_SKY ? chunk.skyLight : chunk.blockLight;
    arr[blockIndex(x & 15, y, z & 15)] = v;
    this.world.markBlockDirty(x, y, z);
  }

  /**
   * Propagate outward from every queued position (flat [x,y,z,...] array).
   * Levels are re-read from storage, so callers only enqueue positions.
   */
  spread(ch, queue) {
    let head = 0;
    while (head < queue.length) {
      const x = queue[head], y = queue[head + 1], z = queue[head + 2];
      head += 3;
      const l = this.getLight(ch, x, y, z);
      if (l <= 1) continue; // level 1 cannot spread further (1 - cost <= 0)
      for (let d = 0; d < 6; d++) {
        const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
        const op = this.opacityAt(nx, ny, nz);
        if (op >= 15) continue;
        let nl;
        if (ch === CH_SKY && d === DIR_DOWN && l === 15 && op === 0) {
          nl = 15;
        } else {
          nl = l - Math.max(1, op);
        }
        if (nl > this.getLight(ch, nx, ny, nz)) {
          this.setLight(ch, nx, ny, nz, nl);
          queue.push(nx, ny, nz);
        }
      }
    }
  }

  /** Set a light source value and flood it outward. */
  addLight(ch, x, y, z, level) {
    if (level <= this.getLight(ch, x, y, z)) return;
    this.setLight(ch, x, y, z, level);
    this.spread(ch, [x, y, z]);
  }

  /**
   * Remove the light value at (x,y,z) and repair the field around it.
   * Correctly handles removing a source OR inserting an opaque block.
   */
  removeLight(ch, x, y, z) {
    const old = this.getLight(ch, x, y, z);
    if (old === 0) return;
    this.setLight(ch, x, y, z, 0);
    const removal = [x, y, z, old];
    const sources = [];
    let head = 0;
    while (head < removal.length) {
      const rx = removal[head], ry = removal[head + 1], rz = removal[head + 2], rl = removal[head + 3];
      head += 4;
      for (let d = 0; d < 6; d++) {
        const nx = rx + DIRS[d][0], ny = ry + DIRS[d][1], nz = rz + DIRS[d][2];
        const nl = this.getLight(ch, nx, ny, nz);
        if (nl === 0) continue;
        const beam = ch === CH_SKY && d === DIR_DOWN && rl === 15 && nl === 15;
        if (nl < rl || beam) {
          this.setLight(ch, nx, ny, nz, 0);
          removal.push(nx, ny, nz, nl);
          // if we zeroed a light-emitting block, remember to restore it
          if (ch === CH_BLOCK) {
            const b = this.world.getBlock(nx, ny, nz);
            if (b && emissionOf(b.id, b.meta) > 0) sources.push(nx, ny, nz, -1);
          }
        } else {
          sources.push(nx, ny, nz, 0);
        }
      }
    }
    // Phase 2: re-propagate. Restore emitters first, then flood from survivors.
    const queue = [];
    for (let i = 0; i < sources.length; i += 4) {
      const sx = sources[i], sy = sources[i + 1], sz = sources[i + 2];
      if (sources[i + 3] === -1) {
        const b = this.world.getBlock(sx, sy, sz);
        const em = emissionOf(b.id, b.meta);
        if (em > this.getLight(ch, sx, sy, sz)) this.setLight(ch, sx, sy, sz, em);
      }
      queue.push(sx, sy, sz);
    }
    this.spread(ch, queue);
  }

  /**
   * React to a block change. Called by World.setBlock with old/new states.
   * Handles emission changes, opacity changes and skylight beam updates.
   */
  onBlockChanged(x, y, z, oldId, oldMeta, newId, newMeta) {
    const chunk = this.world.chunkAt(x, z);
    if (!chunk || !chunk.lightInitialized) return;

    const oldOp = effOpacity(oldId, oldMeta);
    const newOp = effOpacity(newId, newMeta);
    const oldEmit = emissionOf(oldId, oldMeta);
    const newEmit = emissionOf(newId, newMeta);

    const col = (z & 15) * CHUNK_SIZE + (x & 15);
    const oldHeight = chunk.heights[col];
    chunk.updateHeightAt(x & 15, y, z & 15);
    const newHeight = chunk.heights[col];

    // ---- block light channel ----
    if (newOp > oldOp || newEmit < oldEmit) {
      this.removeLight(CH_BLOCK, x, y, z);
    }
    if (newEmit > 0) {
      this.addLight(CH_BLOCK, x, y, z, newEmit);
    }
    if (newOp < oldOp) {
      // cell opened up: pull light in from neighbors
      const queue = [];
      for (let d = 0; d < 6; d++) {
        queue.push(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]);
      }
      this.spread(CH_BLOCK, queue);
    }

    // ---- skylight channel ----
    if (newOp > oldOp) {
      this.removeLight(CH_SKY, x, y, z);
    } else if (newOp < oldOp) {
      if (newHeight < oldHeight) {
        // column top lowered: re-drop the sun beam
        const queue = [];
        for (let yy = newHeight; yy < oldHeight; yy++) {
          this.setLight(CH_SKY, x, yy, z, 15);
          queue.push(x, yy, z);
        }
        this.spread(CH_SKY, queue);
      } else {
        const queue = [];
        for (let d = 0; d < 6; d++) {
          queue.push(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]);
        }
        this.spread(CH_SKY, queue);
      }
    } else if (newOp > 0 && newOp < 15 && newOp !== oldOp) {
      // partial opacity change (e.g. waterlogging): recompute locally
      this.removeLight(CH_SKY, x, y, z);
      this.removeLight(CH_BLOCK, x, y, z);
    }
  }

  /** Initialize light for a freshly generated/loaded chunk. */
  initChunk(chunk) {
    chunk.computeHeights();
    const baseX = chunk.cx * CHUNK_SIZE;
    const baseZ = chunk.cz * CHUNK_SIZE;
    const skyQueue = [];

    // 1. vertical sun beams
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const h = chunk.heights[z * CHUNK_SIZE + x];
        for (let y = h; y < WORLD_HEIGHT; y++) {
          chunk.skyLight[blockIndex(x, y, z)] = 15;
        }
      }
    }

    // 2. seed lateral spread where a lit cell borders a taller column
    const heightAt = (x, z) => {
      // x/z in chunk-local coords, may be out of range by 1
      if (x >= 0 && x < CHUNK_SIZE && z >= 0 && z < CHUNK_SIZE) {
        return chunk.heights[z * CHUNK_SIZE + x];
      }
      const nc = this.world.chunkAt(baseX + x, baseZ + z);
      if (!nc) return 0;
      return nc.heights[(((baseZ + z) & 15)) * CHUNK_SIZE + ((baseX + x) & 15)];
    };
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const h = chunk.heights[z * CHUNK_SIZE + x];
        const hMax = Math.max(heightAt(x - 1, z), heightAt(x + 1, z), heightAt(x, z - 1), heightAt(x, z + 1));
        for (let y = h; y < hMax; y++) {
          skyQueue.push(baseX + x, y, baseZ + z);
        }
      }
    }

    // 3. pull light across borders from loaded neighbors (both channels)
    const blockQueue = [];
    const pullBorder = (nc, cells) => {
      for (const [wx, y, wz] of cells) {
        const idx = blockIndex(wx & 15, y, wz & 15);
        if (nc.skyLight[idx] > 1) skyQueue.push(wx, y, wz);
        if (nc.blockLight[idx] > 1) blockQueue.push(wx, y, wz);
      }
    };
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nc = this.world.getChunk(chunk.cx + dx, chunk.cz + dz);
      if (!nc || !nc.lightInitialized) continue;
      const cells = [];
      for (let i = 0; i < CHUNK_SIZE; i++) {
        // the neighbor's border column adjacent to us
        const wx = dx === -1 ? baseX - 1 : dx === 1 ? baseX + CHUNK_SIZE : baseX + i;
        const wz = dz === -1 ? baseZ - 1 : dz === 1 ? baseZ + CHUNK_SIZE : baseZ + i;
        for (let y = 0; y < WORLD_HEIGHT; y++) cells.push([wx, y, wz]);
      }
      pullBorder(nc, cells);
    }

    // 4. block-light emitters inside the chunk (placed via edits)
    for (let y = 0; y < WORLD_HEIGHT; y++) {
      for (let z = 0; z < CHUNK_SIZE; z++) {
        for (let x = 0; x < CHUNK_SIZE; x++) {
          const idx = blockIndex(x, y, z);
          const id = chunk.blocks[idx];
          if (id === 0) continue;
          const em = emissionOf(id, chunk.meta[idx]);
          if (em > 0) {
            chunk.blockLight[idx] = em;
            blockQueue.push(baseX + x, y, baseZ + z);
          }
        }
      }
    }

    chunk.lightInitialized = true;
    this.spread(CH_SKY, skyQueue);
    this.spread(CH_BLOCK, blockQueue);
    this.world.markChunkDirty(chunk.cx, chunk.cz);
  }
}

function effOpacity(id, meta) {
  const op = OPACITY[id];
  if (op === 0 && (meta & WATERLOGGED_BIT) !== 0) return 1;
  return op;
}
