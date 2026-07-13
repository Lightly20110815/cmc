/**
 * A 16 x WORLD_HEIGHT x 16 column of blocks stored in flat typed arrays.
 * Index layout: idx = (y * 16 + z) * 16 + x  (x fastest, then z, then y).
 */
import { CHUNK_SIZE, WORLD_HEIGHT } from '../constants.js';
import { OPACITY, WATERLOGGED_BIT } from '../blocks/blocks.js';

export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT;

export function chunkKey(cx, cz) {
  return cx + ',' + cz;
}

export function blockIndex(x, y, z) {
  return (y * CHUNK_SIZE + z) * CHUNK_SIZE + x;
}

export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.key = chunkKey(cx, cz);
    this.blocks = new Uint16Array(CHUNK_VOLUME);
    this.meta = new Uint16Array(CHUNK_VOLUME);
    this.blockLight = new Uint8Array(CHUNK_VOLUME);
    this.skyLight = new Uint8Array(CHUNK_VOLUME);
    /** highest y with light-blocking block, +1, per column (for skylight) */
    this.heights = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
    /** block entities (chest inventories...) keyed by block index */
    this.blockEntities = new Map();
    this.lightInitialized = false;
  }

  getId(x, y, z) {
    return this.blocks[blockIndex(x, y, z)];
  }

  getMeta(x, y, z) {
    return this.meta[blockIndex(x, y, z)];
  }

  set(x, y, z, id, meta = 0) {
    const i = blockIndex(x, y, z);
    this.blocks[i] = id;
    this.meta[i] = meta;
  }

  /** True if the cell attenuates light (opacity > 0 or waterlogged). */
  _blocksLight(idx) {
    return OPACITY[this.blocks[idx]] > 0 || (this.meta[idx] & WATERLOGGED_BIT) !== 0;
  }

  /** Recompute the whole heightmap from block data (used after generation). */
  computeHeights() {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        let y = WORLD_HEIGHT - 1;
        while (y >= 0 && !this._blocksLight(blockIndex(x, y, z))) y--;
        this.heights[z * CHUNK_SIZE + x] = y + 1;
      }
    }
  }

  /** Update one column of the heightmap after a block change. */
  updateHeightAt(x, y, z) {
    const col = z * CHUNK_SIZE + x;
    const blocking = this._blocksLight(blockIndex(x, y, z));
    const h = this.heights[col];
    if (blocking && y + 1 > h) {
      this.heights[col] = y + 1;
    } else if (!blocking && y + 1 === h) {
      let yy = y;
      while (yy >= 0 && !this._blocksLight(blockIndex(x, yy, z))) yy--;
      this.heights[col] = yy + 1;
    }
  }
}
