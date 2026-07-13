/**
 * World: chunk storage, streaming, block access, update cascade, game tick.
 *
 * Streaming model: chunks regenerate deterministically from the seed; player
 * edits are stored as per-chunk diffs (`edits`) so unloading a chunk costs no
 * memory beyond its diff map. Block entities (chest inventories) are parked
 * in `entityStore` while their chunk is unloaded.
 *
 * Update cascade: any setBlock enqueues neighbor updates. Each update first
 * runs support checks (pop unsupported attachments), then the installed
 * system handlers (redstone, fluids). Handlers may set blocks themselves;
 * the queue drains until stable, which keeps circuit reactions deterministic.
 */
import { CHUNK_SIZE, WORLD_HEIGHT, DIRS, DAY_LENGTH } from '../constants.js';
import { Chunk, chunkKey, blockIndex } from './chunk.js';
import { BLOCK, blockDefs, IS_SOLID, isWaterlogged, pistonFacing, pistonExtended, plateActive } from '../blocks/blocks.js';
import { LightEngine } from '../light/lightEngine.js';
import { TickScheduler, getScheduledHandler } from '../sim/scheduler.js';
import { normalizeSeed } from '../math/rng.js';
import { checkSupport } from '../interact/support.js';
import { Inventory } from '../inventory/inventory.js';

export const FLAG_RECORD = 1, FLAG_UPDATE = 2, FLAG_LIGHT = 4, FLAG_DIRTY = 8;
export const FLAGS_ALL = FLAG_RECORD | FLAG_UPDATE | FLAG_LIGHT | FLAG_DIRTY;
/** flags for programmatic placement that shouldn't count as a player edit */
export const FLAGS_SIM = FLAG_UPDATE | FLAG_LIGHT | FLAG_DIRTY | FLAG_RECORD;

export class World {
  constructor({ seed = 0, generator = null } = {}) {
    this.seed = normalizeSeed(seed);
    this.generator = generator;
    /** @type {Map<string, Chunk>} */
    this.chunks = new Map();
    /** @type {Map<string, Map<number, number>>} chunkKey -> blockIndex -> (id<<16)|meta */
    this.edits = new Map();
    /** @type {Map<string, Map<number, any>>} parked block entities of unloaded chunks */
    this.entityStore = new Map();
    this.scheduler = new TickScheduler();
    this.light = new LightEngine(this);
    this.gameTime = 0;
    this.timeOfDay = 1000;
    this.doDaylightCycle = true;
    /** chunks needing remesh; consumed by the renderer */
    this.dirty = new Set();
    this.updateQueue = [];
    this.updateHead = 0;
    this.flushing = false;
    /** piston animation state: destKey -> {id,meta,from:[x,y,z],dir,start,duration,kind} */
    this.movingBlocks = new Map();
    /** entities that pressure plates / pistons can see: {getAABB(): number[]} */
    this.entities = [];
    /** installed neighbor-update handlers (redstone, water) */
    this.updateHandlers = [];
    this.onChunkLoaded = null;
    this.onChunkUnloaded = null;
    /** set of "x,y,z" keys of pressure plates currently active (perf aid) */
    this.activePlates = new Set();
  }

  // ------------------------------------------------------------------
  // chunk management
  // ------------------------------------------------------------------
  getChunk(cx, cz) {
    return this.chunks.get(chunkKey(cx, cz)) || null;
  }

  chunkAt(x, z) {
    return this.chunks.get(chunkKey(x >> 4, z >> 4)) || null;
  }

  isChunkLoaded(cx, cz) {
    return this.chunks.has(chunkKey(cx, cz));
  }

  loadChunk(cx, cz) {
    const key = chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (chunk) return chunk;
    chunk = new Chunk(cx, cz);
    if (this.generator) this.generator.generate(chunk);
    const ed = this.edits.get(key);
    if (ed) {
      for (const [idx, packed] of ed) {
        chunk.blocks[idx] = packed >>> 16;
        chunk.meta[idx] = packed & 0xffff;
      }
    }
    const es = this.entityStore.get(key);
    if (es) {
      chunk.blockEntities = es;
      this.entityStore.delete(key);
    }
    this.chunks.set(key, chunk);
    this.light.initChunk(chunk);
    this.markChunkDirty(cx, cz);
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      this.markChunkDirty(cx + dx, cz + dz);
    }
    if (this.onChunkLoaded) this.onChunkLoaded(chunk);
    return chunk;
  }

  unloadChunk(cx, cz) {
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    if (chunk.blockEntities.size > 0) {
      this.entityStore.set(key, chunk.blockEntities);
    }
    this.chunks.delete(key);
    this.dirty.delete(key);
    if (this.onChunkUnloaded) this.onChunkUnloaded(key);
  }

  // ------------------------------------------------------------------
  // block access
  // ------------------------------------------------------------------
  getBlockId(x, y, z) {
    if (y < 0) return BLOCK.BEDROCK;
    if (y >= WORLD_HEIGHT) return BLOCK.AIR;
    const chunk = this.chunkAt(x, z);
    if (!chunk) return BLOCK.AIR;
    return chunk.blocks[blockIndex(x & 15, y, z & 15)];
  }

  getBlockMeta(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const chunk = this.chunkAt(x, z);
    if (!chunk) return 0;
    return chunk.meta[blockIndex(x & 15, y, z & 15)];
  }

  getBlock(x, y, z) {
    return { id: this.getBlockId(x, y, z), meta: this.getBlockMeta(x, y, z) };
  }

  isSolid(id) {
    return IS_SOLID[id] === 1;
  }

  /** bound accessor for shape functions */
  getBlockFn = (x, y, z) => this.getBlock(x, y, z);

  setBlock(x, y, z, id, meta = 0, flags = FLAGS_ALL) {
    if (y < 0 || y >= WORLD_HEIGHT) return false;
    const chunk = this.chunkAt(x, z);
    if (!chunk) return false;
    const idx = blockIndex(x & 15, y, z & 15);
    const oldId = chunk.blocks[idx];
    const oldMeta = chunk.meta[idx];
    if (oldId === id && oldMeta === meta) return false;

    if (oldId === BLOCK.CHEST && id !== BLOCK.CHEST) chunk.blockEntities.delete(idx);
    if (oldId === BLOCK.PRESSURE_PLATE && id !== BLOCK.PRESSURE_PLATE) {
      this.activePlates.delete(x + ',' + y + ',' + z);
    }

    chunk.blocks[idx] = id;
    chunk.meta[idx] = meta;

    if (flags & FLAG_RECORD) {
      let ed = this.edits.get(chunk.key);
      if (!ed) {
        ed = new Map();
        this.edits.set(chunk.key, ed);
      }
      ed.set(idx, ((id << 16) | (meta & 0xffff)) >>> 0);
    }

    if (flags & FLAG_LIGHT) {
      this.light.onBlockChanged(x, y, z, oldId, oldMeta, id, meta);
    } else {
      chunk.updateHeightAt(x & 15, y, z & 15);
    }

    if (flags & FLAG_DIRTY) this.markBlockDirty(x, y, z);

    if (flags & FLAG_UPDATE) {
      this.enqueueUpdate(x, y, z);
      for (let d = 0; d < 6; d++) {
        this.enqueueUpdate(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]);
      }
      this.flushUpdates();
    }
    return true;
  }

  setMeta(x, y, z, meta, flags = FLAGS_ALL) {
    return this.setBlock(x, y, z, this.getBlockId(x, y, z), meta, flags);
  }

  /**
   * Gameplay-safe removal: refuses unbreakable blocks, removes paired halves
   * (doors, piston bases/heads), leaves water when the block was waterlogged.
   */
  destroyBlock(x, y, z) {
    const id = this.getBlockId(x, y, z);
    if (id === BLOCK.AIR) return false;
    const def = blockDefs[id];
    if (!def.breakable) return false;
    const meta = this.getBlockMeta(x, y, z);

    if (id === BLOCK.DOOR) {
      const otherY = (meta & 1) ? y - 1 : y + 1;
      if (this.getBlockId(x, otherY, z) === BLOCK.DOOR) {
        this.setBlock(x, otherY, z, BLOCK.AIR, 0);
      }
    } else if ((id === BLOCK.PISTON || id === BLOCK.STICKY_PISTON) && pistonExtended(meta)) {
      const dir = pistonFacing(meta);
      const hx = x + DIRS[dir][0], hy = y + DIRS[dir][1], hz = z + DIRS[dir][2];
      if (this.getBlockId(hx, hy, hz) === BLOCK.PISTON_HEAD) {
        this.setBlock(hx, hy, hz, BLOCK.AIR, 0);
      }
    } else if (id === BLOCK.PISTON_HEAD) {
      const dir = pistonFacing(meta);
      const bx = x - DIRS[dir][0], by = y - DIRS[dir][1], bz = z - DIRS[dir][2];
      const bid = this.getBlockId(bx, by, bz);
      if (bid === BLOCK.PISTON || bid === BLOCK.STICKY_PISTON) {
        this.setBlock(bx, by, bz, BLOCK.AIR, 0);
      }
    }

    if (isWaterlogged(meta)) {
      this.setBlock(x, y, z, BLOCK.WATER, 0);
    } else {
      this.setBlock(x, y, z, BLOCK.AIR, 0);
    }
    return true;
  }

  // ------------------------------------------------------------------
  // update cascade
  // ------------------------------------------------------------------
  enqueueUpdate(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return;
    this.updateQueue.push(x, y, z);
  }

  flushUpdates() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      let guard = 0;
      while (this.updateHead < this.updateQueue.length) {
        if (++guard > 200000) {
          // safety valve against pathological update storms
          this.updateQueue.length = 0;
          this.updateHead = 0;
          break;
        }
        const x = this.updateQueue[this.updateHead];
        const y = this.updateQueue[this.updateHead + 1];
        const z = this.updateQueue[this.updateHead + 2];
        this.updateHead += 3;
        if (!this.chunkAt(x, z)) continue;
        if (!checkSupport(this, x, y, z)) continue; // popped off
        for (const handler of this.updateHandlers) {
          handler(this, x, y, z);
        }
        const id = this.getBlockId(x, y, z);
        // blocks whose *shape* depends on neighbors need a remesh on updates
        if (id === BLOCK.FENCE || id === BLOCK.REDSTONE_DUST) this.markBlockDirty(x, y, z);
      }
      this.updateQueue.length = 0;
      this.updateHead = 0;
    } finally {
      this.flushing = false;
    }
  }

  // ------------------------------------------------------------------
  // dirty chunk tracking (renderer input)
  // ------------------------------------------------------------------
  markChunkDirty(cx, cz) {
    if (this.chunks.has(chunkKey(cx, cz))) this.dirty.add(chunkKey(cx, cz));
  }

  markBlockDirty(x, y, z) {
    const cx = x >> 4, cz = z >> 4;
    this.markChunkDirty(cx, cz);
    const lx = x & 15, lz = z & 15;
    if (lx === 0) this.markChunkDirty(cx - 1, cz);
    if (lx === 15) this.markChunkDirty(cx + 1, cz);
    if (lz === 0) this.markChunkDirty(cx, cz - 1);
    if (lz === 15) this.markChunkDirty(cx, cz + 1);
    if (lx === 0 && lz === 0) this.markChunkDirty(cx - 1, cz - 1);
    if (lx === 15 && lz === 0) this.markChunkDirty(cx + 1, cz - 1);
    if (lx === 0 && lz === 15) this.markChunkDirty(cx - 1, cz + 1);
    if (lx === 15 && lz === 15) this.markChunkDirty(cx + 1, cz + 1);
  }

  consumeDirty() {
    if (this.dirty.size === 0) return null;
    const out = this.dirty;
    this.dirty = new Set();
    return out;
  }

  // ------------------------------------------------------------------
  // block entities (chests)
  // ------------------------------------------------------------------
  getBlockEntity(x, y, z) {
    const chunk = this.chunkAt(x, z);
    if (!chunk) return null;
    const idx = blockIndex(x & 15, y, z & 15);
    let ent = chunk.blockEntities.get(idx);
    if (!ent && chunk.blocks[idx] === BLOCK.CHEST) {
      const inv = new Inventory(27);
      ent = { type: 'chest', inv };
      inv.onChange = () => this.onContainerChanged(x, y, z);
      chunk.blockEntities.set(idx, ent);
    } else if (ent && ent.inv && !ent.inv.onChange) {
      ent.inv.onChange = () => this.onContainerChanged(x, y, z);
    }
    return ent || null;
  }

  /** Comparator input from a container block, or -1 if not a container. */
  getContainerSignal(x, y, z) {
    if (this.getBlockId(x, y, z) !== BLOCK.CHEST) return -1;
    const ent = this.getBlockEntity(x, y, z);
    return ent ? ent.inv.comparatorSignal() : 0;
  }

  /** Called when a container's content changes: wake nearby comparators. */
  onContainerChanged(x, y, z) {
    for (let d = 0; d < 6; d++) {
      this.enqueueUpdate(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]);
      // comparators can read a container through one solid block
      this.enqueueUpdate(x + DIRS[d][0] * 2, y + DIRS[d][1] * 2, z + DIRS[d][2] * 2);
    }
    this.flushUpdates();
  }

  // ------------------------------------------------------------------
  // ticking
  // ------------------------------------------------------------------
  tick() {
    this.gameTime++;
    if (this.doDaylightCycle) this.timeOfDay = (this.timeOfDay + 1) % DAY_LENGTH;

    const due = this.scheduler.popDue(this.gameTime);
    for (const e of due) {
      if (this.getBlockId(e.x, e.y, e.z) !== e.id) continue;
      const handler = getScheduledHandler(e.id);
      if (handler) handler(this, e.x, e.y, e.z, e.data);
    }
    this.flushUpdates();
    this.tickPlates();
  }

  /** Discover pressure plates newly stood on by entities. */
  tickPlates() {
    for (const ent of this.entities) {
      const box = ent.getAABB();
      const x0 = Math.floor(box[0] - 0.05), x1 = Math.floor(box[3] + 0.05);
      const y0 = Math.floor(box[1] - 0.1), y1 = Math.floor(box[4]);
      const z0 = Math.floor(box[2] - 0.05), z1 = Math.floor(box[5] + 0.05);
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          for (let x = x0; x <= x1; x++) {
            if (this.getBlockId(x, y, z) !== BLOCK.PRESSURE_PLATE) continue;
            if (!entityOnPlate(box, x, y, z)) continue;
            const meta = this.getBlockMeta(x, y, z);
            if (!plateActive(meta)) {
              this.setMeta(x, y, z, meta | 1);
              this.activePlates.add(x + ',' + y + ',' + z);
              this.scheduler.schedule(this.gameTime, x, y, z, BLOCK.PRESSURE_PLATE, 20);
              // strong power flows through the block below the plate
              this.enqueueUpdate(x, y - 1, z);
              for (let d = 0; d < 6; d++) {
                this.enqueueUpdate(x + DIRS[d][0], y - 1 + DIRS[d][1], z + DIRS[d][2]);
              }
              this.flushUpdates();
            }
          }
        }
      }
    }
  }

  /** True if any registered entity AABB rests on the plate's detection box. */
  anyEntityOnPlate(x, y, z) {
    for (const ent of this.entities) {
      if (entityOnPlate(ent.getAABB(), x, y, z)) return true;
    }
    return false;
  }
}

function entityOnPlate(box, x, y, z) {
  const px0 = x + 1 / 16, px1 = x + 15 / 16;
  const pz0 = z + 1 / 16, pz1 = z + 15 / 16;
  const py0 = y, py1 = y + 0.25;
  return box[0] < px1 && box[3] > px0 && box[2] < pz1 && box[5] > pz0 && box[1] < py1 && box[4] > py0;
}
