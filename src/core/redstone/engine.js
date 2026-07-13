/**
 * Redstone engine — implemented from first principles of the vanilla model.
 *
 * Power model:
 *  - Signal levels 0..15.
 *  - STRONG power charges an opaque "conductor" block so hard that dust can
 *    read power from it. Sources of strong power into a block: a lit redstone
 *    torch directly below it, a lever/button attached to it, a pressure plate
 *    on top of it, a repeater/comparator facing into it.
 *  - WEAK power = strong power OR dust sitting on / pointing into the block.
 *    A weakly powered block activates adjacent mechanisms and turns off
 *    attached torches, but does NOT feed adjacent dust (the classic rule).
 *  - Redstone blocks / torches / levers... are power *components*: they feed
 *    dust and mechanisms directly but never charge blocks (except the rules
 *    above).
 *
 * Timing: 1 redstone tick = 2 game ticks. Torches invert with 1 rt delay and
 * burn out when toggled 8 times within 60 game ticks. Repeaters delay 1-4 rt
 * and can be locked from the side. Comparators re-measure at fire time.
 *
 * Dust propagation: when a dust cell updates, its connected network (bounded
 * BFS) recomputes from all external injections with -1 falloff per dust hop.
 * This converges instantly and deterministically instead of storming updates.
 */
import {
  BLOCK, blockDefs, dustPower, rsTorchLit, rsTorchBurned, torchAttach,
  repeaterFacing, repeaterDelay, repeaterPowered, repeaterLocked,
  comparatorFacing, comparatorSubtract, comparatorSignal,
  leverOn, leverAttach, buttonPowered, buttonAttach, plateActive,
  lampLit, doorUpper, IS_FULL_CUBE, IS_OPAQUE
} from '../blocks/blocks.js';
import { DIRS, DIR_DOWN, DIR_UP, HFACING_DIRS, HFACING_VEC, OPPOSITE } from '../constants.js';
import { registerScheduledHandler } from '../sim/scheduler.js';

export const RT = 2; // game ticks per redstone tick
const TORCH_BURNOUT_TOGGLES = 8;
const TORCH_BURNOUT_WINDOW = 60;
const TORCH_RELIGHT_DELAY = 160;
export const PISTON_ANIM_TICKS = 4; // 200ms -> >=12 interpolation frames @60fps

const key = (x, y, z) => x + ',' + y + ',' + z;

const isConductor = (id) => blockDefs[id].conductor;

// ---------------------------------------------------------------------------
// Dust connection shape
// ---------------------------------------------------------------------------

/**
 * How dust at (x,y,z) connects toward horizontal dir d:
 * 0 = none, 1 = level/side, 2 = up-slope (also renders climbing the wall).
 */
export function dustConnection(world, x, y, z, d) {
  const [dx, , dz] = DIRS[d];
  const nx = x + dx, nz = z + dz;
  const nid = world.getBlockId(nx, y, nz);
  if (nid === BLOCK.REDSTONE_DUST) return 1;
  // up-slope: dust on top of a full neighbor block, not cut by an opaque
  // block above us (glass doesn't cut — vanilla rule)
  if (!IS_OPAQUE[world.getBlockId(x, y + 1, z)] && IS_FULL_CUBE[nid] &&
    world.getBlockId(nx, y + 1, nz) === BLOCK.REDSTONE_DUST) {
    return 2;
  }
  // down-slope: neighbor cell doesn't cut (not opaque), with dust one below
  if (!IS_OPAQUE[nid] && world.getBlockId(nx, y - 1, nz) === BLOCK.REDSTONE_DUST) {
    return 1;
  }
  // components dust visually/logically connects to
  switch (nid) {
    case BLOCK.REDSTONE_TORCH:
    case BLOCK.LEVER:
    case BLOCK.REDSTONE_BLOCK:
    case BLOCK.PRESSURE_PLATE:
    case BLOCK.BUTTON:
    case BLOCK.COMPARATOR:
      return 1;
    case BLOCK.REPEATER: {
      const f = repeaterFacing(world.getBlockMeta(nx, y, nz));
      const axisDir = HFACING_DIRS[f];
      if (axisDir === d || axisDir === OPPOSITE[d]) return 1;
      return 0;
    }
    default:
      return 0;
  }
}

/**
 * The set of horizontal dirs this dust points into. No connections => a
 * cross that points every way (classic behavior).
 */
export function dustShape(world, x, y, z) {
  const conn = [0, 0, 0, 0]; // by hfacing index (N,E,S,W)
  let count = 0;
  for (let h = 0; h < 4; h++) {
    const c = dustConnection(world, x, y, z, HFACING_DIRS[h]);
    conn[h] = c;
    if (c) count++;
  }
  if (count === 0) return { conn: [1, 1, 1, 1], cross: true };
  if (count === 1) {
    // single connection renders/points as a straight line
    const h = conn.findIndex((c) => c);
    conn[(h + 2) % 4] = Math.max(conn[(h + 2) % 4], 1);
  }
  return { conn, cross: false };
}

function dustPointsInto(world, dustX, dustY, dustZ, d) {
  const h = HFACING_DIRS.indexOf(d);
  if (h < 0) return false;
  return dustShape(world, dustX, dustY, dustZ).conn[h] > 0;
}

// ---------------------------------------------------------------------------
// Power queries
// ---------------------------------------------------------------------------

/** Strong power fed INTO the (conductor) block at (x,y,z). */
export function getStrongPower(world, x, y, z) {
  let p = 0;
  // lit redstone torch directly below powers the block above it
  const below = world.getBlock(x, y - 1, z);
  if (below.id === BLOCK.REDSTONE_TORCH && rsTorchLit(below.meta)) p = 15;
  // pressure plate resting on top
  const above = world.getBlock(x, y + 1, z);
  if (above.id === BLOCK.PRESSURE_PLATE && plateActive(above.meta)) p = 15;
  for (let d = 0; d < 6 && p < 15; d++) {
    const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
    const n = world.getBlock(nx, ny, nz);
    switch (n.id) {
      case BLOCK.LEVER:
        if (leverOn(n.meta)) {
          const [sx, sy, sz] = DIRS[leverAttach(n.meta) || DIR_DOWN];
          if (nx + sx === x && ny + sy === y && nz + sz === z) p = 15;
        }
        break;
      case BLOCK.BUTTON:
        if (buttonPowered(n.meta)) {
          const [sx, sy, sz] = DIRS[buttonAttach(n.meta) || DIR_DOWN];
          if (nx + sx === x && ny + sy === y && nz + sz === z) p = 15;
        }
        break;
      case BLOCK.REPEATER:
        if (repeaterPowered(n.meta)) {
          const f = HFACING_DIRS[repeaterFacing(n.meta)];
          if (nx + DIRS[f][0] === x && nz + DIRS[f][2] === z && ny === y) p = 15;
        }
        break;
      case BLOCK.COMPARATOR: {
        const sig = comparatorSignal(n.meta);
        if (sig > 0) {
          const f = HFACING_DIRS[comparatorFacing(n.meta)];
          if (nx + DIRS[f][0] === x && nz + DIRS[f][2] === z && ny === y) p = Math.max(p, sig);
        }
        break;
      }
    }
  }
  return p;
}

/** Weak power of the block at (x,y,z): strong power + dust contributions. */
export function getWeakPower(world, x, y, z) {
  if (!isConductor(world.getBlockId(x, y, z))) return 0;
  let p = getStrongPower(world, x, y, z);
  // dust sitting on top powers the block beneath it
  const above = world.getBlock(x, y + 1, z);
  if (above.id === BLOCK.REDSTONE_DUST) p = Math.max(p, dustPower(above.meta));
  // dust at the same level pointing into this block
  for (let h = 0; h < 4 && p < 15; h++) {
    const d = HFACING_DIRS[h];
    const nx = x + DIRS[d][0], nz = z + DIRS[d][2];
    const n = world.getBlock(nx, y, nz);
    if (n.id === BLOCK.REDSTONE_DUST && dustPower(n.meta) > 0 &&
      dustPointsInto(world, nx, y, nz, OPPOSITE[d])) {
      p = Math.max(p, dustPower(n.meta));
    }
  }
  return p;
}

export function isBlockPowered(world, x, y, z) {
  return getWeakPower(world, x, y, z) > 0;
}

/** Does the component at neighbor cell `n` emit power toward (x,y,z)? */
function componentPowerToward(world, nx, ny, nz, x, y, z) {
  const n = world.getBlock(nx, ny, nz);
  switch (n.id) {
    case BLOCK.REDSTONE_TORCH: {
      if (!rsTorchLit(n.meta)) return 0;
      // powers everything except the block it is attached to
      const a = torchAttach(n.meta) || DIR_DOWN;
      const [sx, sy, sz] = DIRS[a];
      if (nx + sx === x && ny + sy === y && nz + sz === z) return 0;
      return 15;
    }
    case BLOCK.REDSTONE_BLOCK:
      return 15;
    case BLOCK.LEVER:
      return leverOn(n.meta) ? 15 : 0;
    case BLOCK.BUTTON:
      return buttonPowered(n.meta) ? 15 : 0;
    case BLOCK.PRESSURE_PLATE:
      return plateActive(n.meta) ? 15 : 0;
    case BLOCK.REPEATER: {
      if (!repeaterPowered(n.meta)) return 0;
      const f = HFACING_DIRS[repeaterFacing(n.meta)];
      return nx + DIRS[f][0] === x && ny === y && nz + DIRS[f][2] === z ? 15 : 0;
    }
    case BLOCK.COMPARATOR: {
      const sig = comparatorSignal(n.meta);
      if (sig <= 0) return 0;
      const f = HFACING_DIRS[comparatorFacing(n.meta)];
      return nx + DIRS[f][0] === x && ny === y && nz + DIRS[f][2] === z ? sig : 0;
    }
    case BLOCK.REDSTONE_DUST: {
      const p = dustPower(n.meta);
      if (p <= 0) return 0;
      if (ny === y + 1 && nx === x && nz === z) return p; // dust on top of us
      if (ny === y) {
        // same level: dust pointing at us
        const d = dirBetween(x, y, z, nx, ny, nz);
        if (d >= 2 && dustPointsInto(world, nx, ny, nz, OPPOSITE[d])) return p;
      }
      return 0;
    }
    default:
      return 0;
  }
}

function dirBetween(x, y, z, nx, ny, nz) {
  for (let d = 0; d < 6; d++) {
    if (x + DIRS[d][0] === nx && y + DIRS[d][1] === ny && z + DIRS[d][2] === nz) return d;
  }
  return -1;
}

/**
 * Mechanism activation (lamps, pistons, doors...): powered by any adjacent
 * component or any adjacent weakly-powered block. `excludeDir` skips one
 * face (a piston ignores power from in front of it).
 */
export function isMechanismPowered(world, x, y, z, excludeDir = -1) {
  for (let d = 0; d < 6; d++) {
    if (d === excludeDir) continue;
    const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
    if (componentPowerToward(world, nx, ny, nz, x, y, z) > 0) return true;
    if (isConductor(world.getBlockId(nx, ny, nz)) && isBlockPowered(world, nx, ny, nz)) return true;
  }
  return false;
}

/** Power arriving at a dust cell from non-dust sources. */
function dustInjection(world, x, y, z) {
  let p = 0;
  for (let d = 0; d < 6 && p < 15; d++) {
    const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
    const nid = world.getBlockId(nx, ny, nz);
    if (nid === BLOCK.REDSTONE_DUST) continue; // handled by the graph
    // dust reads STRONG power from adjacent blocks (weak is invisible to it)
    if (isConductor(nid)) {
      p = Math.max(p, getStrongPower(world, nx, ny, nz));
      continue;
    }
    const comp = componentPowerToward(world, nx, ny, nz, x, y, z);
    p = Math.max(p, comp);
  }
  return p;
}

/** Dust graph neighbors (same level, up-slope, down-slope). */
function dustNeighbors(world, x, y, z) {
  const out = [];
  const aboveOwnCuts = IS_OPAQUE[world.getBlockId(x, y + 1, z)];
  for (let h = 0; h < 4; h++) {
    const d = HFACING_DIRS[h];
    const nx = x + DIRS[d][0], nz = z + DIRS[d][2];
    const nid = world.getBlockId(nx, y, nz);
    if (nid === BLOCK.REDSTONE_DUST) {
      out.push([nx, y, nz]);
      continue;
    }
    if (!aboveOwnCuts && IS_FULL_CUBE[nid] &&
      world.getBlockId(nx, y + 1, nz) === BLOCK.REDSTONE_DUST) {
      out.push([nx, y + 1, nz]); // up the slope
    }
    if (!IS_OPAQUE[nid] &&
      world.getBlockId(nx, y - 1, nz) === BLOCK.REDSTONE_DUST) {
      out.push([nx, y - 1, nz]); // down the slope
    }
  }
  return out;
}

/**
 * Recompute the whole dust network containing (x,y,z): gather the connected
 * component, compute injections, relax levels (-1 per hop), write changes.
 */
export function recomputeDustNetwork(world, x, y, z) {
  if (world.getBlockId(x, y, z) !== BLOCK.REDSTONE_DUST) return;
  const nodes = [];
  const index = new Map();
  const stack = [[x, y, z]];
  index.set(key(x, y, z), 0);
  nodes.push([x, y, z]);
  while (stack.length) {
    const [cx, cy, cz] = stack.pop();
    for (const nb of dustNeighbors(world, cx, cy, cz)) {
      const k = key(nb[0], nb[1], nb[2]);
      if (!index.has(k)) {
        if (nodes.length >= 4096) break; // network size guard
        index.set(k, nodes.length);
        nodes.push(nb);
        stack.push(nb);
      }
    }
  }

  const levels = new Array(nodes.length);
  const buckets = Array.from({ length: 16 }, () => []);
  for (let i = 0; i < nodes.length; i++) {
    const [nx, ny, nz] = nodes[i];
    levels[i] = dustInjection(world, nx, ny, nz);
    if (levels[i] > 0) buckets[levels[i]].push(i);
  }
  for (let level = 15; level > 1; level--) {
    for (const i of buckets[level]) {
      if (levels[i] !== level) continue; // superseded
      const [nx, ny, nz] = nodes[i];
      for (const nb of dustNeighbors(world, nx, ny, nz)) {
        const j = index.get(key(nb[0], nb[1], nb[2]));
        if (j !== undefined && levels[j] < level - 1) {
          levels[j] = level - 1;
          buckets[level - 1].push(j);
        }
      }
    }
  }

  // write back and fan out updates where power changed
  for (let i = 0; i < nodes.length; i++) {
    const [nx, ny, nz] = nodes[i];
    const meta = world.getBlockMeta(nx, ny, nz);
    if (dustPower(meta) === levels[i]) continue;
    world.setBlock(nx, ny, nz, BLOCK.REDSTONE_DUST, (meta & ~15) | levels[i], 13 /* no auto updates */);
    // neighbors react; blocks we power must also update *their* neighbors
    world.enqueueUpdate(nx, ny, nz);
    for (let d = 0; d < 6; d++) {
      world.enqueueUpdate(nx + DIRS[d][0], ny + DIRS[d][1], nz + DIRS[d][2]);
    }
    updateAroundBlock(world, nx, ny - 1, nz); // the floor we sit on
    for (let h = 0; h < 4; h++) {
      const d = HFACING_DIRS[h];
      if (dustPointsInto(world, nx, ny, nz, d)) {
        updateAroundBlock(world, nx + DIRS[d][0], ny, nz + DIRS[d][2]);
      }
    }
  }
}

/** Enqueue updates on a block and its neighbors (power flows "through" it). */
function updateAroundBlock(world, x, y, z) {
  if (!isConductor(world.getBlockId(x, y, z))) return;
  world.enqueueUpdate(x, y, z);
  for (let d = 0; d < 6; d++) {
    world.enqueueUpdate(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]);
  }
}

// ---------------------------------------------------------------------------
// Component inputs
// ---------------------------------------------------------------------------

/** Analog input into a repeater/comparator back side. */
function backInput(world, x, y, z, facingH, analogContainers) {
  const f = HFACING_DIRS[facingH];
  const bx = x - DIRS[f][0], by = y, bz = z - DIRS[f][2];
  const b = world.getBlock(bx, by, bz);
  switch (b.id) {
    case BLOCK.REDSTONE_DUST:
      return dustPower(b.meta);
    case BLOCK.REDSTONE_TORCH:
      return rsTorchLit(b.meta) ? 15 : 0;
    case BLOCK.REDSTONE_BLOCK:
      return 15;
    case BLOCK.LEVER:
      return leverOn(b.meta) ? 15 : 0;
    case BLOCK.BUTTON:
      return buttonPowered(b.meta) ? 15 : 0;
    case BLOCK.PRESSURE_PLATE:
      return plateActive(b.meta) ? 15 : 0;
    case BLOCK.REPEATER: {
      if (repeaterFacing(b.meta) === facingH) return repeaterPowered(b.meta) ? 15 : 0;
      return 0;
    }
    case BLOCK.COMPARATOR: {
      if (comparatorFacing(b.meta) === facingH) return comparatorSignal(b.meta);
      return 0;
    }
    default: {
      if (analogContainers) {
        const direct = world.getContainerSignal(bx, by, bz);
        if (direct >= 0) return direct;
        if (isConductor(b.id)) {
          // comparators read a container through one solid block
          const cx = bx - DIRS[f][0], cz = bz - DIRS[f][2];
          const through = world.getContainerSignal(cx, by, cz);
          if (through >= 0) return Math.max(through, getWeakPower(world, bx, by, bz));
          return getWeakPower(world, bx, by, bz); // analog block reading
        }
        return 0;
      }
      if (isConductor(b.id) && isBlockPowered(world, bx, by, bz)) return 15;
      return 0;
    }
  }
}

/** Side input for comparators (and repeater locking). */
function sideInput(world, x, y, z, facingH, forLock) {
  let best = 0;
  for (const side of [(facingH + 1) % 4, (facingH + 3) % 4]) {
    const d = HFACING_DIRS[side];
    const sx = x + DIRS[d][0], sz = z + DIRS[d][2];
    const s = world.getBlock(sx, y, sz);
    switch (s.id) {
      case BLOCK.REPEATER:
        // must point INTO us: its facing dir goes from it toward us
        if (HFACING_DIRS[repeaterFacing(s.meta)] === OPPOSITE[d] && repeaterPowered(s.meta)) {
          best = Math.max(best, 15);
        }
        break;
      case BLOCK.COMPARATOR:
        if (HFACING_DIRS[comparatorFacing(s.meta)] === OPPOSITE[d]) {
          best = Math.max(best, comparatorSignal(s.meta));
        }
        break;
      case BLOCK.REDSTONE_DUST:
        if (!forLock) best = Math.max(best, dustPower(s.meta));
        break;
      case BLOCK.REDSTONE_BLOCK:
        if (!forLock) best = Math.max(best, 15);
        break;
    }
  }
  return best;
}

export function computeComparatorOutput(world, x, y, z, meta) {
  const f = comparatorFacing(meta);
  const back = backInput(world, x, y, z, f, true);
  const side = sideInput(world, x, y, z, f, false);
  if (comparatorSubtract(meta)) return Math.max(0, back - side);
  return back >= side ? back : 0;
}

// ---------------------------------------------------------------------------
// Neighbor-changed reactions
// ---------------------------------------------------------------------------

export function redstoneNeighborChanged(world, x, y, z) {
  const id = world.getBlockId(x, y, z);
  switch (id) {
    case BLOCK.REDSTONE_DUST:
      recomputeDustNetwork(world, x, y, z);
      return;
    case BLOCK.REDSTONE_TORCH: {
      const meta = world.getBlockMeta(x, y, z);
      if (rsTorchBurned(meta)) return; // relight is scheduled
      const a = torchAttach(meta) || DIR_DOWN;
      const [sx, sy, sz] = DIRS[a];
      const powered = isBlockPowered(world, x + sx, y + sy, z + sz);
      const shouldBeLit = !powered;
      if (rsTorchLit(meta) !== shouldBeLit &&
        !world.scheduler.hasPending(x, y, z, BLOCK.REDSTONE_TORCH)) {
        world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.REDSTONE_TORCH, RT);
      }
      return;
    }
    case BLOCK.REPEATER: {
      const meta = world.getBlockMeta(x, y, z);
      const f = repeaterFacing(meta);
      const locked = sideInput(world, x, y, z, f, true) > 0;
      if (locked !== repeaterLocked(meta)) {
        world.setBlock(x, y, z, BLOCK.REPEATER, locked ? meta | 32 : meta & ~32, 13);
        world.markBlockDirty(x, y, z);
        if (locked) return; // freeze current output
      }
      if (locked) return;
      const input = backInput(world, x, y, z, f, false) > 0;
      const k = key(x, y, z);
      const pending = world.repeaterPending ? world.repeaterPending.get(k) : undefined;
      const target = pending !== undefined ? pending : repeaterPowered(meta);
      if (input !== target) {
        if (!world.repeaterPending) world.repeaterPending = new Map();
        world.repeaterPending.set(k, input);
        world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.REPEATER,
          repeaterDelay(meta) * RT, { power: input });
      }
      return;
    }
    case BLOCK.COMPARATOR: {
      const meta = world.getBlockMeta(x, y, z);
      const out = computeComparatorOutput(world, x, y, z, meta);
      if (out !== comparatorSignal(meta) &&
        !world.scheduler.hasPending(x, y, z, BLOCK.COMPARATOR)) {
        world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.COMPARATOR, RT);
      }
      return;
    }
    case BLOCK.REDSTONE_LAMP: {
      const meta = world.getBlockMeta(x, y, z);
      const powered = isMechanismPowered(world, x, y, z);
      if (powered && !lampLit(meta)) {
        world.setBlock(x, y, z, BLOCK.REDSTONE_LAMP, meta | 1);
      } else if (!powered && lampLit(meta) &&
        !world.scheduler.hasPending(x, y, z, BLOCK.REDSTONE_LAMP)) {
        world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.REDSTONE_LAMP, 4);
      }
      return;
    }
    case BLOCK.DOOR: {
      const meta = world.getBlockMeta(x, y, z);
      const lowerY = doorUpper(meta) ? y - 1 : y;
      if (world.getBlockId(x, lowerY, z) !== BLOCK.DOOR) return;
      const lowerMeta = world.getBlockMeta(x, lowerY, z);
      const powered = isMechanismPowered(world, x, lowerY, z) ||
        (world.getBlockId(x, lowerY + 1, z) === BLOCK.DOOR && isMechanismPowered(world, x, lowerY + 1, z));
      const wasPowered = (lowerMeta & 16) !== 0;
      if (powered === wasPowered) return;
      const open = powered; // power opens, de-power closes
      const newLower = (lowerMeta & ~24) | (powered ? 16 : 0) | (open ? 8 : 0);
      world.setBlock(x, lowerY, z, BLOCK.DOOR, newLower);
      const upMeta = world.getBlockMeta(x, lowerY + 1, z);
      if (world.getBlockId(x, lowerY + 1, z) === BLOCK.DOOR) {
        world.setBlock(x, lowerY + 1, z, BLOCK.DOOR, (upMeta & ~24) | (powered ? 16 : 0) | (open ? 8 : 0));
      }
      return;
    }
    case BLOCK.TRAPDOOR: {
      const meta = world.getBlockMeta(x, y, z);
      const powered = isMechanismPowered(world, x, y, z);
      const wasPowered = (meta & 16) !== 0;
      if (powered === wasPowered) return;
      world.setBlock(x, y, z, BLOCK.TRAPDOOR,
        (meta & ~20) | (powered ? 16 : 0) | (powered ? 4 : 0));
      return;
    }
    default:
      return;
  }
}

// ---------------------------------------------------------------------------
// Scheduled handlers
// ---------------------------------------------------------------------------

registerScheduledHandler(BLOCK.REDSTONE_TORCH, (world, x, y, z) => {
  const meta = world.getBlockMeta(x, y, z);
  if (rsTorchBurned(meta)) {
    // relight attempt after cooldown
    world.setBlock(x, y, z, BLOCK.REDSTONE_TORCH, meta & ~16, 13);
    world.enqueueUpdate(x, y, z);
    world.flushUpdates();
    return;
  }
  const a = torchAttach(meta) || DIR_DOWN;
  const [sx, sy, sz] = DIRS[a];
  const shouldBeLit = !isBlockPowered(world, x + sx, y + sy, z + sz);
  if (rsTorchLit(meta) === shouldBeLit) return;

  // burnout bookkeeping
  if (!world.torchToggles) world.torchToggles = new Map();
  const k = key(x, y, z);
  const list = (world.torchToggles.get(k) || []).filter(
    (t) => world.gameTime - t < TORCH_BURNOUT_WINDOW);
  list.push(world.gameTime);
  world.torchToggles.set(k, list);
  if (list.length > TORCH_BURNOUT_TOGGLES) {
    // burn out: go dark and stay dark until the relight tick
    world.setBlock(x, y, z, BLOCK.REDSTONE_TORCH, (meta & ~8) | 16);
    world.torchToggles.delete(k);
    world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.REDSTONE_TORCH, TORCH_RELIGHT_DELAY);
    afterTorchOutputChange(world, x, y, z);
    return;
  }

  world.setBlock(x, y, z, BLOCK.REDSTONE_TORCH, shouldBeLit ? meta | 8 : meta & ~8);
  afterTorchOutputChange(world, x, y, z);
});

function afterTorchOutputChange(world, x, y, z) {
  // the block above is strongly powered by us: its neighbors must react
  updateAroundBlock(world, x, y + 1, z);
  world.flushUpdates();
}

registerScheduledHandler(BLOCK.REPEATER, (world, x, y, z, data) => {
  const meta = world.getBlockMeta(x, y, z);
  if (world.repeaterPending && world.repeaterPending.get(key(x, y, z)) === data.power) {
    world.repeaterPending.delete(key(x, y, z));
  }
  if (repeaterLocked(meta)) return;
  if (repeaterPowered(meta) === data.power) return;
  world.setBlock(x, y, z, BLOCK.REPEATER, data.power ? meta | 16 : meta & ~16);
  const f = HFACING_DIRS[repeaterFacing(meta)];
  updateAroundBlock(world, x + DIRS[f][0], y, z + DIRS[f][2]);
  world.flushUpdates();
});

registerScheduledHandler(BLOCK.COMPARATOR, (world, x, y, z) => {
  const meta = world.getBlockMeta(x, y, z);
  const out = computeComparatorOutput(world, x, y, z, meta);
  if (out === comparatorSignal(meta)) return;
  world.setBlock(x, y, z, BLOCK.COMPARATOR, (meta & ~(15 << 3)) | (out << 3));
  const f = HFACING_DIRS[comparatorFacing(meta)];
  updateAroundBlock(world, x + DIRS[f][0], y, z + DIRS[f][2]);
  world.flushUpdates();
});

registerScheduledHandler(BLOCK.REDSTONE_LAMP, (world, x, y, z) => {
  const meta = world.getBlockMeta(x, y, z);
  if (lampLit(meta) && !isMechanismPowered(world, x, y, z)) {
    world.setBlock(x, y, z, BLOCK.REDSTONE_LAMP, meta & ~1);
  }
});

registerScheduledHandler(BLOCK.BUTTON, (world, x, y, z) => {
  const meta = world.getBlockMeta(x, y, z);
  if (!buttonPowered(meta)) return;
  world.setBlock(x, y, z, BLOCK.BUTTON, meta & ~8);
  const a = buttonAttach(meta) || DIR_DOWN;
  updateAroundBlock(world, x + DIRS[a][0], y + DIRS[a][1], z + DIRS[a][2]);
  world.flushUpdates();
});

registerScheduledHandler(BLOCK.PRESSURE_PLATE, (world, x, y, z) => {
  const meta = world.getBlockMeta(x, y, z);
  if (!plateActive(meta)) return;
  if (world.anyEntityOnPlate(x, y, z)) {
    world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.PRESSURE_PLATE, 20);
    return;
  }
  world.setBlock(x, y, z, BLOCK.PRESSURE_PLATE, meta & ~1);
  world.activePlates.delete(key(x, y, z));
  updateAroundBlock(world, x, y - 1, z);
  world.flushUpdates();
});

/**
 * Hooks for World.setBlock: when a lever/button/plate/torch flips ON via
 * setMeta (player interaction), surrounding blocks need second-degree
 * updates. We piggyback on the update cascade: this function is installed as
 * an update handler and reacts to *any* position change.
 */
export function redstoneUpdateHandler(world, x, y, z) {
  redstoneNeighborChanged(world, x, y, z);
}
